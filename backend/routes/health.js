// routes/health.js
const express = require("express");
const Sentry = require("../lib/sentry");
const { formatInTimeZone } = require("date-fns-tz");

const router = express.Router();

// ---------- health ----------
router.get("/api/health", (req, res) => {
  try {
    res.json({ ok: true });
  } catch (err) {
    Sentry.captureException(err);
    res.status(500).json({ error: "Health check failed" });
  }
});

// ---------- /api/time ----------
router.get("/api/time", (req, res) => {
  try {
    const tz = (req.query.tz || "").trim() || "UTC";
    const nowUtc = new Date();
    let resolvedTz = tz;
    let nowInTzDateStr;

    try {
      nowInTzDateStr = formatInTimeZone(nowUtc, tz, "yyyy-MM-dd HH:mm:ssXXX");
    } catch (e) {
      console.warn("[/api/time] invalid tz, using UTC", tz, e?.message);
      resolvedTz = "UTC";
      nowInTzDateStr = formatInTimeZone(nowUtc, "UTC", "yyyy-MM-dd HH:mm:ssXXX");
    }

    res.json({
      nowUtc: nowUtc.toISOString(),
      nowInTz: nowInTzDateStr,
      resolvedTz,
    });
  } catch (err) {
    Sentry.captureException(err);
    res.status(500).json({ error: "Failed to resolve time" });
  }
});

module.exports = router;
