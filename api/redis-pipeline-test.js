
export default async function handler(req, res) {
  try {
    const url = process.env.UPSTASH_REDIS_REST_URL;
    const token = process.env.UPSTASH_REDIS_REST_TOKEN;

    if (!url || !token) {
      return res.status(500).json({ error: "Redis settings missing" });
    }

    const response = await fetch(url.replace(/\/+$/, "") + "/pipeline", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify([
        ["SET", "robertPosts:pipeline-test", "OK"],
        ["GET", "robertPosts:pipeline-test"],
        ["DEL", "robertPosts:pipeline-test"]
      ])
    });

    const data = await response.json();

    if (!response.ok || !Array.isArray(data)) {
      throw new Error(JSON.stringify(data));
    }

    return res.status(200).json({
      success: true,
      pipelineResults: data.map(item => item.result),
      testKeyDeleted: data[2]?.result === 1
    });

  } catch (error) {
    console.error("Pipeline Test Error:", error);
    return res.status(500).json({
      success: false,
      error: error.message
    });
  }
}
