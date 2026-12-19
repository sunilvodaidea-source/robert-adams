
export default async function handler(req, res) {
  try {
    const url = process.env.UPSTASH_REDIS_REST_URL;
    const token = process.env.UPSTASH_REDIS_REST_TOKEN;

    if (!url || !token) {
      throw new Error("Redis Environment Variables missing");
    }

    const response = await fetch(url.replace(/\/+$/, ""), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(["PING"])
    });

    const data = await response.json();

    if (!response.ok || data.error) {
      throw new Error(data.error || "Redis connection failed");
    }

    return res.status(200).json({
      success: true,
      redis: data.result
    });

  } catch (error) {
    console.error("Redis Test Error:", error.message);

    return res.status(500).json({
      success: false,
      error: error.message
    });
  }
}
