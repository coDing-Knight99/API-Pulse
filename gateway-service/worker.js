import crypto from 'crypto';
import redis from './db/Redis.js';
import Log from './models/Log.js';

const STREAM = 'queue:logs:stream';
const LEGACY_LIST = 'queue:logs';
const GROUP = 'log-workers';
const BATCH_SIZE = 100;
const CLAIM_IDLE_MS = 60_000;
const POLL_BLOCK_MS = 5_000;
const CONSUMER = `${process.env.HOSTNAME || 'worker'}-${process.pid}-${crypto.randomUUID()}`;

const workerRedis = redis.duplicate();
workerRedis.on('error', (err) => {
    console.error('Worker Redis error:', err);
});

  

let stopping = false;
let running = false;

async function ensureGroup() {
    try {
        await workerRedis.xgroup('CREATE', STREAM, GROUP, '0', 'MKSTREAM');
    } catch (error) {
        if (!String(error.message).includes('BUSYGROUP')) throw error;
    }
}

async function migrateLegacyBatch() {
    const migrated = await workerRedis.eval(`
        local moved = 0
        for i = 1, 100 do
          local payload = redis.call('RPOP', KEYS[1])
          if not payload then break end
          redis.call('XADD', KEYS[2], '*', 'payload', payload)
          moved = moved + 1
        end
        return moved
    `, 2, LEGACY_LIST, STREAM);
    return Number(migrated);
}

function decodeEntries(entries) {
    return entries.map(([id, fields]) => {
        const payloadIndex = fields.indexOf('payload');
        if (payloadIndex < 0) throw new Error(`Stream entry ${id} has no payload`);
        return { id, log: JSON.parse(fields[payloadIndex + 1]) };
    });
}

async function persistAndAck(entries) {
    if (!entries.length) return;
    const decoded = decodeEntries(entries);
    await Log.bulkWrite(decoded.map(({ log }) => ({
        updateOne: {
            filter: { request_id: log.request_id },
            update: { $setOnInsert: log },
            upsert: true,
        },
    })), { ordered: false });
    await workerRedis.xack(STREAM, GROUP, ...decoded.map(({ id }) => id));
}

async function reclaimPending() {
    const result = await workerRedis.xautoclaim(
        STREAM, GROUP, CONSUMER, CLAIM_IDLE_MS, '0-0', 'COUNT', BATCH_SIZE
    );
    const entries = result?.[1] || [];
    if (entries.length) await persistAndAck(entries);
}

async function readNew() {
    const result = await workerRedis.xreadgroup(
        'GROUP', GROUP, CONSUMER,
        'COUNT', BATCH_SIZE,
        'BLOCK', POLL_BLOCK_MS,
        'STREAMS', STREAM, '>'
    );
    const entries = result?.flatMap(([, messages]) => messages) || [];
    if (entries.length) await persistAndAck(entries);
}

async function runWorker() {
    if (running) return;
    running = true;
    try {
        await ensureGroup();
        while((await migrateLegacyBatch()) > 0 && !stopping) {
            // Continue migrating legacy entries until none are left or stopping is requested
        }
        while (!stopping) {
            try {
                await reclaimPending();
                await readNew();
            } catch (error) {
                console.error('Log worker cycle failed; pending entries will be retried:', error);
                await new Promise(resolve => setTimeout(resolve, 2000));
            }
        }
    } finally {
        running = false;
    }
}

export default function startWorker() {
    runWorker().catch(error => {
        console.error('Log worker stopped unexpectedly:', error);
    });
    return async () => {
        stopping = true;
        await workerRedis.quit();
        while (running) await new Promise(resolve => setTimeout(resolve, 50));
    };
}
