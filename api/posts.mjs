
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

    
// READ POSTS FROM REDIS + AUTO RECOVERY
if (req.method === "GET") {

  // 1. Read Redis IDs
  const ids = await redisCommand(["SMEMBERS", idsKey]);

  const redisPosts = new Map();

  // 2. Load existing Redis posts
  if (Array.isArray(ids) && ids.length > 0) {

    for (let start = 0; start < ids.length; start += 50) {

      const batch = ids.slice(start, start + 50);

      const results = await redisPipeline(
        batch.map(id => ["GET", postPrefix + id])
      );

      for (let i = 0; i < batch.length; i++) {

        const value = results[i];

        if (value) {
          const post = JSON.parse(value);

          if (post && post.id) {
            redisPosts.set(post.id, post);
          }
        }
      }
    }
  }

  // 3. Check Firestore backup
  const snapshot = await firestore
    .collection("robertPosts")
    .get();

  let recovered = 0;

  const missing = snapshot.docs.filter(
    doc => !redisPosts.has(doc.id)
  );

  // 4. Recover missing posts in batches
  for (let start = 0; start < missing.length; start += 50) {

    const batch = missing.slice(start, start + 50);

    // Check whether Redis already has these keys
    const existing = await redisPipeline(
      batch.map(doc => ["GET", postPrefix + doc.id])
    );

    const restoreCommands = [];

    for (let i = 0; i < batch.length; i++) {

      const doc = batch[i];

      if (existing[i]) {

        // Preserve existing Redis version
        const post = JSON.parse(existing[i]);

        if (post && post.id) {
          redisPosts.set(post.id, post);
        }

        restoreCommands.push([
          "SADD",
          idsKey,
          doc.id
        ]);

      } else {

        // Recover only missing posts
        const post = {
          ...doc.data(),
          id: doc.id
        };

        restoreCommands.push([
          "SET",
          postPrefix + doc.id,
          JSON.stringify(post),
          "NX"
        ]);

        restoreCommands.push([
          "SADD",
          idsKey,
          doc.id
        ]);
      }
    }

    if (restoreCommands.length > 0) {

      const results = await redisPipeline(restoreCommands);

      for (let i = 0; i < batch.length; i++) {

        if (existing[i]) {
          continue;
        }

        const setResult = results[i * 2];

        if (setResult === "OK") {

          const post = {
            ...batch[i].data(),
            id: batch[i].id
          };

          redisPosts.set(post.id, post);
          recovered++;

        } else {

          // Another request may have restored it first
          const value = await redisCommand([
            "GET",
            postPrefix + batch[i].id
          ]);

          if (value) {
            const post = JSON.parse(value);

            if (post && post.id) {
              redisPosts.set(post.id, post);
            }
          }
        }
      }
    }
  }

  const posts = Array.from(redisPosts.values());

  console.log("Redis Auto Recovery:", recovered);
  console.log("Total Posts:", posts.length);

  return res.status(200).json({
    storage: "Redis",
    backup: "Firestore",
    count: posts.length,
    recovered,
    posts
  });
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

  } // Main try/catch END

} // Handler END
