
export default async function handler(req, res) {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  const key = "robertPosts:v1";

  if (!url || !token) {
    return res.status(500).json({
      error: "Redis environment variables missing"
    });
  }

  if (req.method === "GET") {
    try {
      const response = await fetch(`${url}/get/${key}`, {
        headers: {
          Authorization: `Bearer ${token}`
        }
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error("Redis read failed");
      }

      if (!result.result) {
        return res.status(404).json({
          cached: false,
          message: "Cache empty"
        });
      }

      return res.status(200).json({
        cached: true,
        posts: JSON.parse(result.result)
      });
    } catch (error) {
      return res.status(500).json({
        error: "Redis read failed"
      });
    }
  }

  return res.status(405).json({
    error: "Method not allowed"
  });
}
