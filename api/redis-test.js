
import { Redis } from "@upstash/redis";

export default async function handler(req, res) {
  try {
    const redis = Redis.fromEnv();

    await redis.set("robert:test", "Redis Connected Successfully");

    const result = await redis.get("robert:test");

    return res.status(200).json({
      success: true,
      message: result
    });

  } catch (error) {
    console.error("Redis Test Error:", error);

    return res.status(500).json({
      success: false,
      error: error.message
    });
  }
}
