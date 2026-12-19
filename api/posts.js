
import { initializeApp, cert, getApps } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";

export default async function handler(req, res) {
  const url = process.env.UPSTASH_REDIS_REST_URL;
const redisUrl = url.replace(/\/+$/, "");
const token = process.env.UPSTASH_REDIS_REST_TOKEN;
const key = "robertPosts:v1";

  try {
    if (!url || !token || !process.env.FIREBASE_SERVICE_ACCOUNT) {
      return res.status(500).json({
        error: "Server configuration missing"
      });
    }

    const serviceAccount = JSON.parse(
      process.env.FIREBASE_SERVICE_ACCOUNT
    );

    serviceAccount.private_key =
      serviceAccount.private_key.replace(/\\n/g, "\n");

    if (!getApps().length) {
      initializeApp({
        credential: cert(serviceAccount)
      });
    }

    const db = getFirestore();
(async function(){
  const snap = await window.db
    .collection("robertPosts")
    .get();

  const posts = snap.docs.map(d => ({
    id: d.id,
    ...d.data()
  }));

  const json = JSON.stringify(posts);
  const bytes = new Blob([json]).size;

  console.log("Total Posts:", posts.length);
  console.log("Total Size:", (bytes / 1024 / 1024).toFixed(2), "MB");
  console.log("Total Bytes:", bytes);
})();
    async function redisCommand(command) {
      const response = await fetch(redisUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify(command)
      });

      const result = await response.json();

      if (!response.ok || result.error) {
  throw new Error(
    `Redis HTTP ${response.status}: ${result.error || "Unknown error"}`
  );
}

      return result.result;
    }

    if (req.method === "GET") {
      try {
        const cached = await redisCommand(["GET", key]);

        if (cached) {
          return res.status(200).json({
            cached: true,
            posts: JSON.parse(cached)
          });
        }
      } catch (error) {
        console.error("Redis read error:", error.message);
      }

      const snapshot = await db.collection("robertPosts").get();

      const posts = snapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      }));

      try {
        await redisCommand([
          "SET", key, JSON.stringify(posts), "EX", "60"
        ]);
      } catch (error) {
        console.error("Redis write error:", error.message);
      }

      return res.status(200).json({
        cached: false,
        posts
      });
    }

    if (req.method === "POST") {
      const authHeader = req.headers.authorization || "";
      const idToken = authHeader.startsWith("Bearer ")
        ? authHeader.slice(7)
        : "";

      if (!idToken) {
        return res.status(401).json({
          error: "Login required"
        });
      }

      const decoded = await getAuth().verifyIdToken(idToken);

      if (decoded.email !== "sunilvodaidea@gmail.com") {
        return res.status(403).json({
          error: "Admin only"
        });
      }

      await redisCommand(["DEL", key]);

      return res.status(200).json({
        success: true
      });
    }

    return res.status(405).json({
      error: "Method not allowed"
    });

  } catch (error) {
    console.error("Posts API error:", error);
    return res.status(500).json({
      error: "Server error"
    });
  }
}
