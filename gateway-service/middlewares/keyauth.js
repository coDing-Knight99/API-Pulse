import mongoose from "mongoose";
import ApiKey from "../models/apikey.js";
import redis from "../db/Redis.js";
import crypto from "crypto";
const keyauth = async (req, res, next) => {
    try {
        const apiKey = req.headers['x-api-key'];
        if (!apiKey) {
            return res.status(401).json({ error: 'Unauthorized' });
        }
        const hashedKey = crypto.createHash('sha256').update(apiKey).digest('hex');
        const cachedKey = await redis.get(`apikey:${hashedKey}`);
        if (cachedKey) {
            req.apiKey = JSON.parse(cachedKey);
            req.userInfo = { user_id: req.apiKey.user_id, tier: req.apiKey.tier, hashedKey: req.apiKey.apikey };
        } else {
            const key = await ApiKey.findOne({ apikey: hashedKey, isActive: true }).lean();
            if (!key) {
                return res.status(401).json({ error: 'Unauthorized' });
            }
            req.apiKey = key;
            req.userInfo = { user_id: req.apiKey.user_id, tier: req.apiKey.tier, hashedKey: req.apiKey.apikey };
            await redis.setex(`apikey:${hashedKey}`, 3600, JSON.stringify(key)); // Cache for 1 hour
        }
        next();
    } catch (error) {
        return res.status(500).json({ error: error.toString() });
    }
};
export default keyauth;