import mongoose from "mongoose";
import ApiKey from "../models/apikey.js";
import crypto from "crypto";
const keyauth = async (req, res, next) => {
    try {
        const apiKey = req.headers['x-api-key'];
        if (!apiKey) {
            return res.status(401).json({ error: 'Unauthorized' });
        }
        const hashedKey = crypto.createHash('sha256').update(apiKey).digest('hex');
        const key = await ApiKey.findOne({ apikey: hashedKey, isActive: true });
        if (!key) {
            return res.status(401).json({ error: 'Unauthorized' });
        }
        req.apiKey = key;
        key.requestsCount = (key.requestsCount || 0) + 1;
        await key.save();
        req.userInfo = { user_id: req.apiKey.user_id, tier: req.apiKey.tier, hashedKey: req.apiKey.apikey };
        next();
    } catch (error) {
        return res.status(500).json({ error: error.toString() });
    }
};
export default keyauth;