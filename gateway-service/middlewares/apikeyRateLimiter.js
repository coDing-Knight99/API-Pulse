import redis from '../db/Redis.js';
import ApiKey from '../models/apikey.js';
import crypto from 'crypto';

const apikeyRateLimiter = async (req, res, next) => {
    try {
        const apiKey = req.headers['x-api-key'];
        if (!apiKey) {
            return res.status(401).json({ message: 'API key missing' });
        }
        const hashedKey = crypto.createHash('sha256').update(apiKey).digest('hex');
        const key = 'apikey:' + hashedKey;
        const windowSize = 60;
        const metakey = 'apikeymeta:' + hashedKey;
        let ApiKeyMeta = await redis.get(metakey);

        if (!ApiKeyMeta) {

            await redis.set(metakey, JSON.stringify({ tier: req.userInfo.tier }));
            await redis.expire(metakey, 3600);
            ApiKeyMeta = await redis.get(metakey);
        }
        ApiKeyMeta = JSON.parse(ApiKeyMeta);
        if (!ApiKeyMeta) {
            return res.status(401).json({ message: 'Invalid API key' });
        }
        let max_requests = (ApiKeyMeta.tier === 'Enterprise') ? 10000 : (ApiKeyMeta.tier === 'Pro') ? 1000 : 100;
        let requests = await redis.get(key);
        requests = requests ? parseInt(requests) : 0;
        if (requests >= max_requests) {
            res.rateLimited = true;
            return res.status(429).json({ message: 'Too many requests. Please try again later.' });
        }
        if (requests === 0) {
            await redis.set(key, 1);
            await redis.expire(key, windowSize);
        }
        else {
            await redis.incr(key);
        }

        next();
    } catch (err) {
        console.error('Error in API key rate limiter:', err);
        return res.status(500).json({ message: 'Internal server error' });
    }
}

export default apikeyRateLimiter;