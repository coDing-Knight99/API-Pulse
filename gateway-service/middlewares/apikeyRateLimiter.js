import { consumeToken } from '../utils/tokenBucket.js';

const apikeyRateLimiter = async (req, res, next) => {
    try {
        const tier = req.userInfo?.tier;
        const policies = {
            Starter: { capacity: 60, refillPerSecond: 1 },
            Pro: { capacity: 300, refillPerSecond: 5 },
            Enterprise: { capacity: 1000, refillPerSecond: 1000 / 60 },
        };
        const policy = policies[tier];
        const hashedKey = req.userInfo?.hashedKey;
        if (!policy || !hashedKey) {
            return res.status(401).json({ message: 'Invalid API key' });
        }
        
        const result = await consumeToken({ key: `ratelimit:apikey:${hashedKey}`, ...policy });
        res.setHeader('X-RateLimit-Limit', policy.capacity);
        res.setHeader('X-RateLimit-Remaining', result.remaining);
        if (!result.allowed) {
            req.rateLimited = true;
            res.setHeader('Retry-After', Math.max(1, Math.ceil(result.retryAfterMs / 1000)));
            return res.status(429).json({ message: 'Too many requests. Please try again later.' });
        }
        return next();
    } catch (err) {
        console.error('Error in API key rate limiter:', err);
        return res.status(503).json({ message: 'Rate limiting is temporarily unavailable.' });
    }
}

export default apikeyRateLimiter;
