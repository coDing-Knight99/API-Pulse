
import { consumeTokens } from "../utils/tokenBucket.js";

const tokenBucketMiddleware = async (req, res, next) => {
    try {
        req.startTime = Date.now();

        // 1. Validate API key and identify tier
        const tier = req.userInfo?.tier;
        const hashedKey = req.userInfo?.hashedKey;

        if (!tier || !hashedKey) {
            return res.status(401).json({
                message: "Invalid API key"
            });
        }

        // 2. API key policies
        const policies = {
            Starter: {
                capacity: 100,
                refillPerSecond: 1
            },
            Pro: {
                capacity: 300,
                refillPerSecond: 5
            },
            Enterprise: {
                capacity: 1000,
                refillPerSecond: 1000 / 60
            }
        };

        const policy = policies[tier];

        if (!policy) {
            return res.status(401).json({
                message: "Invalid API key"
            });
        }

        // 3. IP policy
        const ip = req.ip || req.socket.remoteAddress;

        const ipPolicy = {
            capacity: Number(
                process.env.IP_RATE_LIMIT_CAPACITY || 100
            ),
            refillPerSecond: Number(
                process.env.IP_RATE_LIMIT_REFILL_PER_SECOND ||
                (100 / 60)
            )
        };

        // 4. Consume both policies atomically
        const result = await consumeTokens([
            {
                key: `ratelimit:ip:${ip}`,
                capacity: ipPolicy.capacity,
                refillPerSecond: ipPolicy.refillPerSecond
            },
            {
                key: `ratelimit:apikey:${hashedKey}`,
                capacity: policy.capacity,
                refillPerSecond: policy.refillPerSecond
            }
        ]);

        // 5. Rate limit headers
        res.setHeader(
            "X-RateLimit-Limit",
            policy.capacity
        );

        res.setHeader(
            "X-RateLimit-Remaining",
            result.remaining[1] ?? 0
        );

        // 6. Reject if either policy fails
        if (!result.allowed) {
            req.rateLimited = true;

            if (result.retryAfterMs > 0) {
                res.setHeader(
                    "Retry-After",
                    Math.ceil(result.retryAfterMs / 1000)
                );
            }

            return res.status(429).json({
                message: "Too many requests. Please try again later."
            });
        }

        next();

    } catch (err) {
        console.error("Token bucket error:", err);

        return res.status(500).json({
            message: "Internal Server Error"
        });
    }
};

export default tokenBucketMiddleware;
