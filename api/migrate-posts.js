
import {
  initializeApp,
  cert,
  getApps
} from "firebase-admin/app";

import { getFirestore } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";

export default async function handler(req, res) {
  try {
    if (req.method !== "POST") {
      return res.status(405).json({
        error: "POST method required"
      });
    }

    const url = process.env.UPSTASH_REDIS_REST_URL;
    const token = process.env.UPSTASH_REDIS_REST_TOKEN;
    const account = process.env.FIREBASE_SERVICE_ACCOUNT;

    if (!url || !token || !account) {
      throw new Error("Server configuration missing");
    }

    // Admin login verification
    const authHeader = req.headers.authorization || "";
    const idToken = authHeader.startsWith("Bearer ")
      ? authHeader.slice(7)
      : "";

    if (!idToken) {
      return res.status(401).json({
        error: "Login required"
      });
    }

    const serviceAccount = JSON.parse(account);

    serviceAccount.private_key =
      serviceAccount.private_key.replace(/\\n/g, "\n");

    if (!getApps().length) {
      initializeApp({
        credential: cert(serviceAccount)
      });
    }

    const decoded = await getAuth().verifyIdToken(idToken);

    if (decoded.email !== "sunilvodaidea@gmail.com") {
      return res.status(403).json({
        error: "Admin only"
      });
    }

    const db = getFirestore();

    // Read all existing Firestore posts
    const snapshot = await db
      .collection("robertPosts")
      .get();

    const posts = snapshot.docs.map(doc => ({
      ...doc.data(),
      id: doc.id
    }));

    const redisUrl = url.replace(/\/+$/, "");
    const pipelineUrl = redisUrl + "/pipeline";

    const idsKey = "robertPosts:v2:ids";

    let inserted = 0;
    let alreadyExisted = 0;

    // Process 10 posts per batch
    for (let start = 0; start < posts.length; start += 10) {
      const batch = posts.slice(start, start + 10);
      const commands = [];

      for (const post of batch) {
        const postKey =
          "robertPosts:v2:post:" + post.id;

        commands.push([
          "SET",
          postKey,
          JSON.stringify(post),
          "NX"
        ]);

        commands.push([
          "SADD",
          idsKey,
          post.id
        ]);
      }

      const response = await fetch(pipelineUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify(commands)
      });

      const results = await response.json();

      if (!response.ok || !Array.isArray(results)) {
        throw new Error("Redis migration batch failed");
      }

      for (let i = 0; i < batch.length; i++) {
        const setResult = results[i * 2];

        if (setResult.error) {
          throw new Error(setResult.error);
        }

        if (setResult.result === "OK") {
          inserted++;
        } else {
          alreadyExisted++;
        }

        if (results[i * 2 + 1].error) {
          throw new Error(results[i * 2 + 1].error);
        }
      }
    }

    // Verify Redis post count
    const countResponse = await fetch(redisUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify([
        "SCARD",
        idsKey
      ])
    });

    const countData = await countResponse.json();

    if (!countResponse.ok || countData.error) {
      throw new Error("Redis verification failed");
    }

    return res.status(200).json({
      success: true,
      firestorePosts: posts.length,
      newlyInserted: inserted,
      alreadyExisted,
      redisPostCount: countData.result,
      storage: "Redis",
      ttl: "Not set",
      firestoreDeleted: false
    });

  } catch (error) {
    console.error("Migration Error:", error);

    return res.status(500).json({
      success: false,
      error: error.message
    });
  }
}
