import redis from '../db/Redis.js';

const consumeTokenScript = `
local capacity = tonumber(ARGV[1])
local refillPerMs = tonumber(ARGV[2])
local now = tonumber(ARGV[3])
local cost = tonumber(ARGV[4])
local state = redis.call('HMGET', KEYS[1], 'tokens', 'updatedAt')
local tokens = tonumber(state[1]) or capacity
local updatedAt = tonumber(state[2]) or now
local elapsed = math.max(0, now - updatedAt)
tokens = math.min(capacity, tokens + elapsed * refillPerMs)
local allowed = 0
local retryAfterMs = 0
if tokens >= cost then
  tokens = tokens - cost
  allowed = 1
else
  retryAfterMs = math.ceil((cost - tokens) / refillPerMs)
end
redis.call('HSET', KEYS[1], 'tokens', tokens, 'updatedAt', now)
local ttl = math.ceil(capacity / refillPerMs)
redis.call('PEXPIRE', KEYS[1], ttl)
return {allowed, math.floor(tokens), retryAfterMs}
`;

export async function consumeToken({ key, capacity, refillPerSecond, cost = 1 }) {
    const result = await redis.eval(
        consumeTokenScript,
        1,
        key,
        capacity,
        refillPerSecond / 1000,
        Date.now(),
        cost
    );

    return {
        allowed: Number(result[0]) === 1,
        remaining: Number(result[1]),
        retryAfterMs: Number(result[2]),
    };
}
