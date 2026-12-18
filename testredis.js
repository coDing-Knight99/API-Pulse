import Redis from "ioredis";

const redisUrl = process.env.REDIS_URL;
const redisHostname = new URL(redisUrl).hostname;

const redis = new Redis(redisUrl, {
    tls: { servername: redisHostname },
});

redis.on("connect", () => {
    console.log("Redis connected");
});

redis.on("error", (err) => {
    console.error(err);
});

async function test() {

    await redis.set("hello", "world");

    const val = await redis.get("hello");

    console.log(val);

    process.exit(0);
}

test();