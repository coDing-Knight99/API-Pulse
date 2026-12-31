import Service from "../models/Service.js";
import redis from "../db/Redis.js";
const serviceauth = async (req, res, next) => {
  try {
    const serviceName = req.params.service_name;
    if (!serviceName) {
      return res
        .status(400)
        .json({ error: "Service name is required in the URL" });
    }
    const cachedService = await redis.get(`service:${serviceName}:${req.user?._id || req.userInfo?.user_id}`);
    if (cachedService) {
      req.service = JSON.parse(cachedService);
    } else {
      const service = await Service.findOne({ service_name: serviceName, owner_id: req.user?._id || req.userInfo?.user_id, isActive: true }).lean();
      if (!service) {
        return res.status(404).json({ error: "Service not found or inactive" });
      }
      req.service = service;
      await redis.setex(`service:${serviceName}:${req.user?._id || req.userInfo?.user_id}`, 3600, JSON.stringify(service)); // Cache for 1 hour
    }
    next();
  } catch (error) {
    return res.status(500).json({ error: error.toString() });
  }
};
export default serviceauth;
