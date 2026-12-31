import Redis from "ioredis";

const redisUrl = process.env.REDIS_URL;
const redisHostname = new URL(redisUrl).hostname;

const redis = new Redis(redisUrl, {
    tls: { servername: redisHostname },
});


redis.on('connect', () => {
    console.log('Redis connected');
});

redis.on('ready', () => {
    console.log('Redis ready');
});

redis.on('error', (err) => {
    console.error('Redis error:', err);
});

redis.on('close', () => {
    console.log('Redis connection closed');
});

redis.on('reconnecting', () => {
    console.log('Redis reconnecting...');
});

export default redis;