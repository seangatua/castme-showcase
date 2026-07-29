// routes/auth.js — no-email device sync: generate a short-lived 6-char
// code on one device, redeem it on another to make both devices the same
// identity going forward (not a one-time stats copy — see redeem-code
// below). The redeeming device adopts the code-generating device's
// anon_id outright, so both devices read/write the exact same stats rows
// from then on; there's nothing to keep back in sync because there's only
// ever one underlying row per table per identity.
const crypto = require("crypto");
const express = require("express");
const supabase = require("../lib/supabaseClient");

const router = express.Router();

// Excludes visually-ambiguous characters (0/O, 1/I) since this gets
// hand-typed on a second device. Always exactly 6 characters — unlike
// Math.random().toString(36), which can yield far fewer digits than
// requested for a meaningful fraction of random values.
const CODE_CHARSET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function generateCode() {
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += CODE_CHARSET[crypto.randomInt(CODE_CHARSET.length)];
  }
  return code;
}

// ---------- POST /api/auth/generate-code (no email, direct display) ----------
router.post("/api/auth/generate-code", async (req, res) => {
  try {
    const { anonId } = req.body;

    if (!anonId) {
      return res.status(400).json({ error: "anonId required" });
    }

    // Collisions should be near-impossible (6 chars from a 33-char set),
    // but retry a couple of times on a unique-violation rather than
    // surfacing a raw 500 for what's ultimately a transient condition.
    let code, dbError;
    for (let attempt = 0; attempt < 3; attempt++) {
      code = generateCode();
      ({ error: dbError } = await supabase
        .from("device_redemption_codes")
        .insert({ anon_id: anonId, email: null, code }));
      if (!dbError) break;
      if (dbError.code !== "23505") break; // not a unique-violation, don't retry
    }

    if (dbError) {
      console.error("[generate-code] DB error:", dbError);
      return res.status(500).json({ error: "Failed to generate code" });
    }

    res.json({ ok: true, code, expiresIn: "24 hours" });
  } catch (err) {
    console.error("[generate-code] error:", err);
    res.status(500).json({ error: "Failed to generate code" });
  }
});

// ---------- POST /api/auth/redeem-code ----------
router.post("/api/auth/redeem-code", async (req, res) => {
  try {
    const { code } = req.body;

    if (!code) {
      return res.status(400).json({ error: "code required" });
    }

    const { data: codeRow, error: lookupError } = await supabase
      .from("device_redemption_codes")
      .select("*")
      .eq("code", code.toUpperCase())
      .maybeSingle();

    if (lookupError) {
      console.error("[redeem-code] lookup error:", lookupError);
      return res.status(500).json({ error: "Failed to look up code" });
    }

    if (!codeRow) {
      return res.status(400).json({ error: "Code not found or invalid" });
    }

    if (new Date(codeRow.expires_at) < new Date()) {
      return res.status(400).json({ error: "Code expired" });
    }

    if (codeRow.redeemed_at) {
      return res.status(400).json({ error: "Code already used" });
    }

    await supabase
      .from("device_redemption_codes")
      .update({ redeemed_at: new Date().toISOString() })
      .eq("id", codeRow.id);

    // No stats copying — the redeeming device adopts this anon_id and
    // uses it for everything going forward, so it's already looking at
    // the exact same rows the origin device is.
    res.json({ ok: true, anonId: codeRow.anon_id });
  } catch (err) {
    console.error("[redeem-code] error:", err);
    res.status(500).json({ error: "Failed to redeem code" });
  }
});

module.exports = router;
