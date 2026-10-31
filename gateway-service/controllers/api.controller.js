import crypto from 'crypto';
import ApiKey from '../models/apikey.js';
const createApiKey = async (req, res) => {
    try {
        let apiKey;
        let hashedKey;
        let existingKey;
        do {
            apiKey = crypto.randomBytes(32).toString('hex');
            hashedKey = crypto.createHash('sha256').update(apiKey).digest('hex');
            existingKey = await ApiKey.findOne({ apikey: hashedKey });
        } while (existingKey);
        const userId = req.user._id;
        const tier = req.body.tier;
        const name = req.body.name;
        const newApiKey = await ApiKey.create({ apikey: hashedKey, name: name, tier: tier, user_id: userId });
        return res.status(200).json({ apiKey });
    } catch (error) {
        return res.status(500).json({ error: error.message });
    }

};

const revokeApiKey = async (req, res) => {
    try {
        const { keyId } = req.body;
        const apiKeyDoc = await ApiKey.findOne({ _id: keyId, isActive: true });
        if (apiKeyDoc.user_id != req.user._id) {
            return res.status(401).json({ message: "Unauthorised" })
        }
        if (apiKeyDoc) {
            apiKeyDoc.isActive = false;
            await apiKeyDoc.save();
        }
        else {
            return res.status(404).json({ message: "API key not found" });
        }
        return res.status(200).json({ message: "API key revoked successfully" });
    } catch (error) {
        return res.status(500).json({ error: error.message });
    }
}

const getApiKeys = async (req, res) => {
    try {
        const userId = req.user._id;
        const apiKeys = (await ApiKey.find({ user_id: userId }));
        apiKeys.sort((a, b) => b.createdAt - a.createdAt);
        return res.status(200).json({ apiKeys });
    } catch (error) {
        return res.status(500).json({ error: error.message });
    }
}

export { createApiKey, revokeApiKey, getApiKeys };