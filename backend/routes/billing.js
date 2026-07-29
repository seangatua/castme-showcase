// routes/billing.js — Stripe subscription lifecycle, cross-device restore,
// and the premium-interest waitlist.
//
// The webhook handler is exported separately from the router because it
// needs express.raw() body parsing mounted BEFORE the global express.json()
// middleware (signature verification needs the exact raw body) — see the
// mounting order in index.js. Every other route here is a normal JSON route
// mounted as part of the router, after express.json().
const express = require("express");
const supabase = require("../lib/supabaseClient");
const stripe = require("../lib/stripeClient");
const resend = require("../lib/resendClient");
const { signRestoreToken, verifyRestoreToken } = require("../lib/restoreToken");
const { checkoutLimiter, portalLimiter, restoreRequestLimiter } = require("../lib/rateLimiters");

const restoreRequestLastSent = new Map(); // email -> timestamp, crude in-memory rate limit

async function upsertPlayerStatsFields(anonId, fields) {
  const { data: current } = await supabase
    .from("player_stats")
    .select("*")
    .eq("anon_id", anonId)
    .maybeSingle();

  const base = current || {
    anon_id: anonId,
    total_games: 0,
    wins: 0,
    losses: 0,
    current_streak: 0,
    best_streak: 0,
    total_guesses_on_wins: 0,
    guess_distribution: [0, 0, 0, 0, 0, 0, 0],
    hard_mode_games: 0,
    hard_mode_wins: 0,
    hard_mode_guess_distribution: [0, 0, 0, 0, 0, 0, 0],
    last_game_number: null,
    archive_access: false,
    hard_mode_access: false,
    premium: false,
  };

  const merged = { ...base, ...fields, updated_at: new Date().toISOString() };
  const { is_initialized, ...payload } = merged;

  const { error } = await supabase
    .from("player_stats")
    .upsert(payload, { onConflict: "anon_id" });

  if (error) {
    console.error("[billing] player_stats upsert error:", error);
    throw error;
  }
}

// A subscription's Stripe customer id can be shared across several devices
// (each device that used the "restore access" flow copies the same
// stripe_customer_id onto its own anon_id row) — so subscription status
// changes must fan out to every matching row, not just one.
async function findAllAnonIdsByStripeCustomer(customerId) {
  const { data } = await supabase
    .from("player_stats")
    .select("anon_id")
    .eq("stripe_customer_id", customerId);
  return (data || []).map((r) => r.anon_id).filter(Boolean);
}

// Mounted directly in index.js with express.raw() — see module comment.
async function webhookHandler(req, res) {
  if (!stripe) return res.status(503).send("Stripe not configured");
  let event;
  try {
    event = stripe.webhooks.constructEvent(
      req.body,
      req.headers["stripe-signature"],
      process.env.STRIPE_WEBHOOK_SECRET
    );
  } catch (err) {
    console.error("[stripe-webhook] signature verification failed:", err.message);
    return res.status(400).send(`Webhook Error: ${err.message}`);
  }

  try {
    switch (event.type) {
      case "checkout.session.completed": {
        const session = event.data.object;
        if (session.mode !== "subscription") break;
        const anonId = session.client_reference_id || session.metadata?.anon_id;
        if (!anonId) {
          console.error("[stripe-webhook] checkout.session.completed with no anon_id", session.id);
          break;
        }
        const email = (session.customer_details?.email || "").toLowerCase() || null;
        await upsertPlayerStatsFields(anonId, {
          premium: true,
          stripe_customer_id: session.customer,
          email,
        });
        console.log("[stripe-webhook] checkout.session.completed -> premium granted", {
          anonId,
          customer: session.customer,
          email,
        });
        break;
      }
      case "customer.subscription.updated": {
        const sub = event.data.object;
        // Portal cancellations set cancel_at_period_end:true immediately but
        // status stays "active" until the period actually ends — only
        // "active"/"trialing" should count as premium here.
        const active = ["active", "trialing"].includes(sub.status);
        const anonIds = await findAllAnonIdsByStripeCustomer(sub.customer);
        for (const anonId of anonIds) {
          await upsertPlayerStatsFields(anonId, { premium: active });
        }
        console.log("[stripe-webhook] customer.subscription.updated", {
          customer: sub.customer,
          status: sub.status,
          premium: active,
          affectedAnonIds: anonIds,
        });
        break;
      }
      case "customer.subscription.deleted": {
        const sub = event.data.object;
        const anonIds = await findAllAnonIdsByStripeCustomer(sub.customer);
        for (const anonId of anonIds) {
          await upsertPlayerStatsFields(anonId, { premium: false });
        }
        console.log("[stripe-webhook] customer.subscription.deleted -> premium revoked", {
          customer: sub.customer,
          affectedAnonIds: anonIds,
        });
        break;
      }
      default:
        break;
    }
    res.json({ received: true });
  } catch (err) {
    console.error("[stripe-webhook] handler error:", err);
    res.status(500).json({ error: "Webhook handler failed" });
  }
}

const router = express.Router();

// POST /api/billing/create-checkout-session — start a subscription purchase
router.post("/api/billing/create-checkout-session", checkoutLimiter, async (req, res) => {
  try {
    if (!stripe) return res.status(503).json({ error: "Billing not configured" });
    const { anonId, plan } = req.body || {};
    if (!anonId) return res.status(400).json({ error: "anonId required" });

    const priceId =
      plan === "annual"
        ? process.env.STRIPE_PRICE_ID_ANNUAL
        : plan === "monthly"
        ? process.env.STRIPE_PRICE_ID_MONTHLY
        : null;
    if (!priceId) return res.status(400).json({ error: "plan must be 'monthly' or 'annual'" });

    const frontendUrl = (process.env.FRONTEND_URL || "https://castme.wtf").replace(/\/$/, "");

    const session = await stripe.checkout.sessions.create({
      mode: "subscription",
      line_items: [{ price: priceId, quantity: 1 }],
      client_reference_id: anonId,
      subscription_data: { metadata: { anon_id: anonId } },
      success_url: `${frontendUrl}/?checkout=success`,
      cancel_url: `${frontendUrl}/?checkout=cancel`,
    });

    res.json({ url: session.url });
  } catch (err) {
    console.error("[billing] create-checkout-session error:", err);
    res.status(500).json({ error: "Failed to start checkout" });
  }
});

// POST /api/billing/restore-request — email a "restore my premium" link
router.post("/api/billing/restore-request", restoreRequestLimiter, async (req, res) => {
  try {
    const { email } = req.body || {};
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!email || !emailRegex.test(email)) {
      return res.status(400).json({ error: "Invalid email" });
    }
    const cleanEmail = email.toLowerCase().trim();

    const lastSent = restoreRequestLastSent.get(cleanEmail);
    if (lastSent && Date.now() - lastSent < 60_000) {
      // Still respond success — don't reveal rate-limit state either.
      return res.json({ ok: true });
    }

    const { data: match } = await supabase
      .from("player_stats")
      .select("anon_id")
      .eq("email", cleanEmail)
      .eq("premium", true)
      .limit(1)
      .maybeSingle();

    // Always respond the same way regardless of match, so this endpoint can't
    // be used to check which emails have a subscription.
    if (match) {
      restoreRequestLastSent.set(cleanEmail, Date.now());
      const token = signRestoreToken(cleanEmail);
      const frontendUrl = (process.env.FRONTEND_URL || "https://castme.wtf").replace(/\/$/, "");
      const restoreUrl = `${frontendUrl}/?restoreToken=${encodeURIComponent(token)}`;
      try {
        await resend.emails.send({
          from: "CastMe <noreply@castme.wtf>",
          to: cleanEmail,
          subject: "Restore your CastMe Premium 🎬",
          html: `
            <html><body style="margin:0; padding:24px; background:#0f172a;">
            <div style="font-family:sans-serif; max-width:480px; margin:0 auto; padding:24px; background:#1e293b; color:#e5e7eb; border-radius:12px;">
              <h2 style="margin:0 0 12px; color:#fff;">Restore your Premium 🎬</h2>
              <p style="opacity:0.8; line-height:1.6; margin:0 0 20px;">
                Tap the button below on this device to restore CastMe Premium. This link expires in 15 minutes.
              </p>
              <a href="${restoreUrl}" style="display:inline-block; background:#6366f1; color:#fff; text-decoration:none; padding:12px 24px; border-radius:999px; font-weight:600;">Restore Premium</a>
              <p style="opacity:0.4; font-size:12px; margin-top:24px;">Didn't request this? You can safely ignore this email.</p>
            </div>
            </body></html>
          `,
        });
      } catch (emailErr) {
        console.error("[billing] restore-request email send failed:", emailErr);
      }
    }

    res.json({ ok: true });
  } catch (err) {
    console.error("[billing] restore-request error:", err);
    res.status(500).json({ error: "Unexpected error" });
  }
});

// POST /api/billing/restore-confirm — grant premium to THIS device's anonId
router.post("/api/billing/restore-confirm", async (req, res) => {
  try {
    const { token, anonId } = req.body || {};
    if (!anonId) return res.status(400).json({ error: "anonId required" });

    let data;
    try {
      data = verifyRestoreToken(token);
    } catch (err) {
      return res.status(400).json({ error: "This link is invalid or has expired" });
    }

    const { data: match } = await supabase
      .from("player_stats")
      .select("stripe_customer_id")
      .eq("email", data.email)
      .eq("premium", true)
      .limit(1)
      .maybeSingle();

    if (!match) {
      return res.status(404).json({ error: "No active premium subscription found for that email" });
    }

    await upsertPlayerStatsFields(anonId, {
      premium: true,
      email: data.email,
      stripe_customer_id: match.stripe_customer_id,
    });

    res.json({ ok: true, premium: true });
  } catch (err) {
    console.error("[billing] restore-confirm error:", err);
    res.status(500).json({ error: "Unexpected error" });
  }
});

// POST /api/billing/portal-session — self-service manage/cancel via Stripe
router.post("/api/billing/portal-session", portalLimiter, async (req, res) => {
  try {
    if (!stripe) return res.status(503).json({ error: "Billing not configured" });
    const { anonId } = req.body || {};
    if (!anonId) return res.status(400).json({ error: "anonId required" });

    const { data } = await supabase
      .from("player_stats")
      .select("stripe_customer_id")
      .eq("anon_id", anonId)
      .maybeSingle();

    if (!data?.stripe_customer_id) {
      return res.status(404).json({ error: "No subscription found on this device" });
    }

    const frontendUrl = (process.env.FRONTEND_URL || "https://castme.wtf").replace(/\/$/, "");
    const portal = await stripe.billingPortal.sessions.create({
      customer: data.stripe_customer_id,
      return_url: frontendUrl,
    });

    res.json({ url: portal.url });
  } catch (err) {
    console.error("[billing] portal-session error:", err);
    res.status(500).json({ error: "Failed to open billing portal" });
  }
});

// ---------- /api/premium/interest ----------
router.post("/api/premium/interest", async (req, res) => {
  try {
    const { anonId, email } = req.body || {};
    if (!email) return res.status(400).json({ error: "email required" });

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      return res.status(400).json({ error: "Invalid email" });
    }

    const cleanEmail = email.toLowerCase().trim();

    // upsert into the dedicated premium-interest table (NOT email_subscribers)
    const { error } = await supabase
      .from("premium_interest")
      .upsert(
        { anon_id: anonId || null, email: cleanEmail },
        { onConflict: "email" }
      );

    if (error) {
      console.error("[premium-interest] upsert error:", error);
      return res.status(500).json({ error: "Failed to save" });
    }

    // premium-specific confirmation email (separate from the daily-reminder one)
    try {
      await resend.emails.send({
        from: "CastMe <noreply@castme.wtf>",
        to: cleanEmail,
        subject: "You're on the CastMe Premium list 🎬",
        html: `
          <html><body style="margin:0; padding:24px; background:#0f172a;">
          <div style="font-family:sans-serif; max-width:480px; margin:0 auto; padding:24px; background:#1e293b; color:#e5e7eb; border-radius:12px;">
            <h2 style="margin:0 0 12px; color:#fff;">You're on the list 🎬</h2>
            <p style="opacity:0.8; line-height:1.6; margin:0 0 16px;">
              Thanks for your interest in <strong>CastMe Premium</strong>. When it launches you'll unlock the full puzzle archive, the CastMe Bot breakdowns that show how the bot cracks each puzzle, hard mode, and an ad-free experience.
            </p>
            <p style="opacity:0.8; line-height:1.6; margin:0 0 20px;">
              We'll email you the moment it drops. Until then — keep your streak alive.
            </p>
            <a href="https://castme.wtf" style="display:inline-block; padding:12px 24px; background:#6366f1; color:#fff; border-radius:999px; text-decoration:none; font-weight:700;">Play today's puzzle →</a>
          </div>
          </body></html>
        `,
      });
    } catch (mailErr) {
      // don't fail the signup if the email send hiccups — the lead is already saved
      console.error("[premium-interest] email send error:", mailErr);
    }

    console.log("[premium-interest]", { anonId, email: cleanEmail });
    res.status(201).json({ ok: true });
  } catch (err) {
    console.error("[premium-interest] unexpected error:", err);
    res.status(500).json({ error: "Unexpected error" });
  }
});

module.exports = { webhookHandler, router };
