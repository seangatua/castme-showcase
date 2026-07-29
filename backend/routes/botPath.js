// routes/botPath.js
const express = require("express");
const { getEntitlements } = require("../lib/entitlements");
const { resolveBotPath } = require("../lib/botPathResolver");

const router = express.Router();

router.get("/api/bot-path", async (req, res) => {
  try {
    const gameNumber = parseInt(req.query.gameNumber, 10);
    const isTV = req.query.gameType === "tv";
    const anonId = (req.query.anonId || "").trim();
    const isHardMode = req.query.isHardMode === "true";
    if (!gameNumber) return res.status(400).json({ error: "gameNumber required" });

    // premium gate — bot replay is strictly a paid-premium feature, unlike
    // archive it does NOT extend to the grandfathered archive_access flag.
    // DEV_UNLOCK_BOT_PATH=true lets you bypass this locally without touching player_stats
    const ent = await getEntitlements(anonId);
    if (!ent.premium && process.env.DEV_UNLOCK_BOT_PATH !== "true") {
      return res.status(403).json({ locked: true, reason: "premium_bot" });
    }

    const botPath = await resolveBotPath({ gameNumber, isTV, isHardMode });
    if (!botPath) return res.status(404).json({ error: "No puzzle found for this game" });

    res.json({ botPath });
  } catch (err) {
    console.error("[bot-path] error:", err);
    res.status(500).json({ error: "Unexpected error" });
  }
});

module.exports = router;
