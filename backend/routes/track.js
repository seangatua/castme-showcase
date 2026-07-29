// routes/track.js
const express = require("express");
const geoip = require("geoip-lite");
const supabase = require("../lib/supabaseClient");

const router = express.Router();

router.post("/api/track", async (req, res) => {
  try {
    const { anonId, eventType, gameNumber, meta } = req.body || {};
    if (!anonId || !eventType) {
      return res.status(400).json({ error: "anonId and eventType required" });
    }

    // Geo enrichment
    const ip = req.headers["x-forwarded-for"]?.split(",")[0]?.trim() || req.socket.remoteAddress;
    const geo = geoip.lookup(ip);
    const geoMeta = geo ? {
      country: geo.country,
      region: geo.region,
      city: geo.city,
      ll: geo.ll, // [lat, lng]
    } : {};

    // bot_replay_viewed and welcome_puzzle_result are console-only — not
    // inserted into Supabase.
    if (eventType === "bot_replay_viewed") {
      const location = [geo?.city, geo?.region, geo?.country].filter(Boolean).join(", ") || "unknown location";
      console.log(`[bot-replay-viewed][${meta?.gameType || "movie"}] anonId=${anonId} location=${location} gameNumber=${gameNumber ?? "—"} at=${new Date().toISOString()}`);
      return res.status(204).end();
    }
    if (eventType === "welcome_puzzle_result") {
      console.log(`[welcome-puzzle-result][${meta?.gameType || "movie"}] anonId=${anonId} result=${meta?.result ?? "—"} gameNumber=${gameNumber ?? "—"} at=${new Date().toISOString()}`);
      return res.status(204).end();
    }
    if (eventType === "loaded" && meta?.gameType === "hub") {
      const location = [geo?.city, geo?.region, geo?.country].filter(Boolean).join(", ") || "unknown location";
      console.log(`[hub-request] anonId=${anonId} location=${location} at=${new Date().toISOString()}`);
    }
    if (eventType === "start_over") {
      // Falls through to the normal insert below (unlike bot_replay_viewed/
      // welcome_puzzle_result above) -- this one's meant to live in both
      // places, not console-only.
      console.log(`[six-degrees-start-over] anonId=${anonId} stage=${meta?.stage || "—"} gameNumber=${gameNumber ?? "—"} at=${new Date().toISOString()}`);
    }

    const payload = {
      anon_id: anonId,
      event_type: eventType,
      game_number: gameNumber ?? null,
      meta: { ...(meta ?? {}), geo: geoMeta },
    };

    const { error } = await supabase.from("events").insert([payload]);
    if (error) {
      console.error("Supabase error inserting event:", error);
      return res.status(500).json({ error: "Failed to insert event" });
    }

    return res.status(204).end();
  } catch (err) {
    console.error("Error in /api/track:", err);
    return res.status(500).json({ error: "Unexpected server error" });
  }
});

module.exports = router;
