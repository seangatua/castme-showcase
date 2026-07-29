// routes/push.js
const express = require("express");
const Sentry = require("../lib/sentry");
const supabase = require("../lib/supabaseClient");
const webpush = require("../lib/webpushClient");
const requireAdmin = require("../lib/requireAdmin");

const router = express.Router();

router.get("/api/push/vapid-public-key", (req, res) => {
  try {
    res.json({ publicKey: process.env.VAPID_PUBLIC_KEY });
  } catch (err) {
    Sentry.captureException(err);
    res.status(500).json({ error: "Failed to get VAPID key" });
  }
});

// ---------- /api/push/subscribe ----------
router.post("/api/push/subscribe", async (req, res) => {
  try {
    const { anonId, subscription, timezone } = req.body || {};

    if (!anonId || !subscription?.endpoint || !subscription?.keys?.p256dh || !subscription?.keys?.auth) {
      console.warn("[push-subscribe] missing fields", { anonId, endpoint: subscription?.endpoint });
      return res.status(400).json({ error: "Missing subscription data" });
    }

    const payload = {
      anon_id: anonId,
      endpoint: subscription.endpoint,
      p256dh: subscription.keys.p256dh,
      auth: subscription.keys.auth,
      timezone: timezone || "UTC",
      updated_at: new Date().toISOString(),
    };

    const { error } = await supabase
      .from("push_subscriptions")
      .upsert(payload, { onConflict: "endpoint" });

    if (error) {
      console.error("[push-subscribe] Supabase upsert error:", error);
      return res.status(500).json({ error: "Failed to save subscription" });
    }

    console.log("[push-subscribe] saved", { anonId, timezone, endpoint: subscription.endpoint.slice(0, 40) + "..." });
    res.status(201).json({ ok: true });
  } catch (err) {
    console.error("[push-subscribe] unexpected error:", err);
    res.status(500).json({ error: "Unexpected error" });
  }
});

// ---------- /api/push/send-daily (admin only) ----------
router.post("/api/push/send-daily", requireAdmin, async (req, res) => {
  try {
    const { data: subs, error } = await supabase
      .from("push_subscriptions")
      .select("*");

    if (error) throw error;

    const { title = "CastMe 🎬", body = "Today's puzzle is ready. Keep your streak alive." } = req.body || {};
    const payload = JSON.stringify({
      title,
      body,
      url: "https://castme.wtf",
    });

    const results = await Promise.allSettled(
      subs.map(sub =>
        webpush.sendNotification({
          endpoint: sub.endpoint,
          keys: { p256dh: sub.p256dh, auth: sub.auth },
        }, payload)
      )
    );

    // Clean up expired subscriptions
    const expired = subs.filter((_, i) =>
      results[i].status === "rejected" &&
      results[i].reason?.statusCode === 410
    );
    if (expired.length > 0) {
      await supabase.from("push_subscriptions")
        .delete()
        .in("endpoint", expired.map(s => s.endpoint));
    }

    const sent = results.filter(r => r.status === "fulfilled").length;
    res.json({ sent, total: subs.length });
  } catch (err) {
    console.error("Error sending push notifications:", err);
    res.status(500).json({ error: "Failed to send notifications" });
  }
});

module.exports = router;
