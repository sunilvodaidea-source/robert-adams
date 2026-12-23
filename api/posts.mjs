
import { randomUUID } from "node:crypto";
import { initializeApp, cert, getApps } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
export default async function handler(req, res) {
  try {
    const url = process.env.UPSTASH_REDIS_REST_URL;
    const token = process.env.UPSTASH_REDIS_REST_TOKEN;
    const account = process.env.FIREBASE_SERVICE_ACCOUNT;

    if (!url || !token || !account) {
      return res.status(500).json({
        error: "Server configuration missing"
      });
    }

    const redisUrl = url.replace(/\/+$/, "");
    const idsKey = "robertPosts:v2:ids";
    const postPrefix = "robertPosts:v2:post:";

    const serviceAccount = JSON.parse(account);
    serviceAccount.private_key =
      serviceAccount.private_key.replace(/\\n/g, "\n");

    if (!getApps().length) {
      initializeApp({
        credential: cert(serviceAccount)
      });
    }
const firestore = getFirestore();
    // Redis Master -> Firestore Slave
async function syncPostToFirestore(post) {
  if (!post || !post.id) {
    throw new Error("Post ID missing for Firestore sync");
  }

  const { id, ...postData } = post;

  await firestore
    .collection("robertPosts")
    .doc(id)
    .set(postData);

  console.log("Firestore Sync Success:", id);
}
    // Firestore Slave Delete Sync
async function deletePostFromFirestore(id) {
  if (!id || typeof id !== "string") {
    throw new Error("Post ID missing");
  }

  await firestore
    .collection("robertPosts")
    .doc(id)
    .delete();

  console.log("Firestore Delete Sync Success:", id);
}
    async function redisCommand(command) {
      const response = await fetch(redisUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify(command)
      });

      const data = await response.json();

      if (!response.ok || data.error) {
        throw new Error(data.error || "Redis command failed");
      }

      return data.result;
    }

    async function redisPipeline(commands) {
      const response = await fetch(redisUrl + "/pipeline", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify(commands)
      });

      const data = await response.json();

      if (!response.ok || !Array.isArray(data)) {
        throw new Error("Redis pipeline failed");
      }

      for (const item of data) {
        if (item.error) throw new Error(item.error);
      }

      return data.map(item => item.result);
    }

    // READ ALL POSTS FROM REDIS
    if (req.method === "GET") {
      const ids = await redisCommand(["SMEMBERS", idsKey]);

      if (!Array.isArray(ids) || ids.length === 0) {
        return res.status(200).json({
          storage: "Redis",
          count: 0,
          posts: []
        });
      }

      const posts = [];

      for (let start = 0; start < ids.length; start += 50) {
        const batch = ids.slice(start, start + 50);

        const results = await redisPipeline(
          batch.map(id => ["GET", postPrefix + id])
        );

        for (const value of results) {
          if (value) {
            posts.push(JSON.parse(value));
          }
        }
      }

      return res.status(200).json({
        storage: "Redis",
        count: posts.length,
        posts
      });
    }

    // ONLY ADMIN CAN WRITE OR DELETE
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

      const body = req.body || {};

      // SAVE OR UPDATE
      if (body.action === "upsert") {

        const post = body.post;

        if (!post || typeof post !== "object") {
          return res.status(400).json({
            error: "Post data missing"
          });
        }

        const id = post.id || randomUUID();

        const savedPost = {
          ...post,
          id
        };

        await redisPipeline([
          ["SET", postPrefix + id, JSON.stringify(savedPost)],
          ["SADD", idsKey, id]
        ]);

        let firestoreSynced = false;

        try {
          await syncPostToFirestore(savedPost);
          firestoreSynced = true;
        } catch (syncError) {
          console.error("Firestore Sync Failed:", syncError);
        }

        return res.status(200).json({
          success: true,
          action: "upsert",
          id,
          firestoreSynced
        });

      } // UPSERT END


      // DELETE POST
      if (body.action === "delete") {

        const id = body.id;

        if (!id || typeof id !== "string") {
          return res.status(400).json({
            error: "Post ID missing"
          });
        }

        await redisPipeline([
          ["DEL", postPrefix + id],
          ["SREM", idsKey, id]
        ]);

        let firestoreSynced = false;

        try {
          await deletePostFromFirestore(id);
          firestoreSynced = true;
        } catch (syncError) {
          console.error("Firestore Delete Sync Failed:", syncError);
        }

        return res.status(200).json({
          success: true,
          action: "deleted",
          id,
          redisDeleted: true,
          firestoreSynced
        });

      } // DELETE END

      return res.status(400).json({
        error: "Unknown action"
      });

    } // POST END


    return res.status(405).json({
      error: "Method not allowed"
    });

  } catch (error) {

    console.error("Posts API error:", error);

    return res.status(500).json({
      error: "Server error",
      details: error.message
    });


      const decoded = await getAuth().verifyIdToken(idToken);

      if (decoded.email !== "sunilvodaidea@gmail.com") {
        return res.status(403).json({
          error: "Admin only"
        });
      }

      const body = req.body || {};

      // SAVE OR UPDATE ONE POST
      if (body.action === "upsert") {
        const post = body.post;

        if (!post || typeof post !== "object") {
          return res.status(400).json({
            error: "Post data missing"
          });
        }

        const id = post.id || randomUUID();

        const savedPost = {
          ...post,
          id
        };

        await redisPipeline([
          ["SET", postPrefix + id, JSON.stringify(savedPost)],
          ["SADD", idsKey, id]
          
        ]);
      let firestoreSynced = false;

try {
  await syncPostToFirestore(savedPost);
  firestoreSynced = true;
} catch (syncError) {
  console.error("Firestore Sync Failed:", syncError);
}

return res.status(200).json({
  success: true,
  action: "upsert",
  id,
  firestoreSynced
});

} // upsert block ಮುಕ್ತಾಯ

// DELETE ONE POST
if (body.action === "delete") {

  const id = body.id;

  if (!id || typeof id !== "string") {
    return res.status(400).json({
      error: "Post ID missing"
    });
  }

  await redisPipeline([
    ["DEL", postPrefix + id],
    ["SREM", idsKey, id]
  ]);

  let firestoreSynced = false;

  try {
    await deletePostFromFirestore(id);
    firestoreSynced = true;
  } catch (syncError) {
    console.error("Firestore Delete Sync Failed:", syncError);
  }

  return res.status(200).json({
    success: true,
    action: "deleted",
    id,
    redisDeleted: true,
    firestoreSynced
  });

} // delete block ಮುಕ್ತಾಯ
