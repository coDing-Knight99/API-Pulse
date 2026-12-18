import { consumeToken } from '../utils/tokenBucket.js';

const ipRateLimiter = async (req, res, next) => {
    try{
        req.startTime = Date.now();
        const ip = req.ip || req.socket.remoteAddress;
        const capacity = Number(process.env.IP_RATE_LIMIT_CAPACITY || 20);
        const refillPerSecond = Number(process.env.IP_RATE_LIMIT_REFILL_PER_SECOND || (20 / 60));
        const result = await consumeToken({ key: `ratelimit:ip:${ip}`, capacity, refillPerSecond });

        res.setHeader('X-RateLimit-Limit', capacity);
        res.setHeader('X-RateLimit-Remaining', result.remaining);
        if (!result.allowed) {
            req.rateLimited = true;
            res.setHeader('Retry-After', Math.max(1, Math.ceil(result.retryAfterMs / 1000)));
            return res.status(429).json({ message: 'Too many requests. Please try again later.' });
        }
        return next();
    } catch (err) {
        console.error('IP rate limiter Redis error:', err);
        return res.status(503).json({ message: 'Rate limiting is temporarily unavailable.' });
    }
};

export default ipRateLimiter;
