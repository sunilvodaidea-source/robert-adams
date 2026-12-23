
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

    // FIRESTORE SYNC
    async function syncPostToFirestore(post) {
      if (!post || !post.id) {
        throw new Error("Post ID missing");
      }

      const { id, ...postData } = post;

      await firestore
        .collection("robertPosts")
        .doc(id)
        .set(postData);
    }

    async function deletePostFromFirestore(id) {
      await firestore
        .collection("robertPosts")
        .doc(id)
        .delete();
    }

    // REDIS COMMAND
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

    // REDIS PIPELINE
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
        if (item.error) {
          throw new Error(item.error);
        }
      }

      return data.map(item => item.result);
    }

    // ==================================
    // GET: REDIS + FIRESTORE AUTO RECOVERY
    // ==================================

    if (req.method === "GET") {

      const ids = await redisCommand([
        "SMEMBERS",
        idsKey
      ]);

      const redisPosts = new Map();

      // Read Redis posts
      if (Array.isArray(ids) && ids.length > 0) {

        for (let start = 0; start < ids.length; start += 50) {

          const batch = ids.slice(start, start + 50);

          const results = await redisPipeline(
            batch.map(id => [
              "GET",
              postPrefix + id
            ])
          );

          for (const value of results) {

            if (value) {
              const post = JSON.parse(value);

              if (post && post.id) {
                redisPosts.set(post.id, post);
              }
            }
          }
        }
      }

      // Read Firestore backup
      const snapshot = await firestore
        .collection("robertPosts")
        .get();

      const missing = snapshot.docs.filter(
        doc => !redisPosts.has(doc.id)
      );

      let recovered = 0;

      // Recover missing posts only
      for (let start = 0; start < missing.length; start += 50) {

        const batch = missing.slice(start, start + 50);

        const existing = await redisPipeline(
          batch.map(doc => [
            "GET",
            postPrefix + doc.id
          ])
        );

        const commands = [];

        for (let i = 0; i < batch.length; i++) {

          const doc = batch[i];

          if (!existing[i]) {

            const post = {
              ...doc.data(),
              id: doc.id
            };

            commands.push([
              "SET",
              postPrefix + doc.id,
              JSON.stringify(post),
              "NX"
            ]);
          }

          commands.push([
            "SADD",
            idsKey,
            doc.id
          ]);
        }

        if (commands.length > 0) {
          await redisPipeline(commands);
        }

        // Read restored/current Redis versions
        const restored = await redisPipeline(
          batch.map(doc => [
            "GET",
            postPrefix + doc.id
          ])
        );

        for (let i = 0; i < batch.length; i++) {

          if (restored[i]) {

            const post = JSON.parse(restored[i]);

            if (post && post.id) {
              redisPosts.set(post.id, post);

              if (!existing[i]) {
                recovered++;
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

    // ==================================
    // POST: ADMIN ONLY
    // ==================================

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
        } catch (error) {
          console.error("Firestore Sync Failed:", error);
        }

        return res.status(200).json({
          success: true,
          action: "upsert",
          id,
          firestoreSynced
        });
      }

      // DELETE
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
        } catch (error) {
          console.error("Firestore Delete Failed:", error);
        }

        return res.status(200).json({
          success: true,
          action: "deleted",
          id,
          redisDeleted: true,
          firestoreSynced
        });
      }

      return res.status(400).json({
        error: "Unknown action"
      });
    }

    return res.status(405).json({
      error: "Method not allowed"
    });

  } catch (error) {

    console.error("Posts API error:", error);

    return res.status(500).json({
      error: "Server error",
      details: error.message
    });
  }
}
