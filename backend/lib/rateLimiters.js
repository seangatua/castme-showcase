// lib/rateLimiters.js — per-IP rate limiters for abuse-prone endpoints.
// All limiters are skipped under NODE_ENV=test so they never interact
// with the Jest suite (Jest sets NODE_ENV=test by default when unset).
const rateLimit = require("express-rate-limit");

const isTest = () => process.env.NODE_ENV === "test";

function makeLimiter({ windowMs, max, message }) {
  return rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    skip: isTest,
    message: { error: message || "Too many requests, please slow down." },
  });
}

module.exports = {
  makeLimiter,

  // Typing-triggered autocomplete. 60/min covers a fast typist across
  // several searches while blocking scripted scraping of the title index.
  searchLimiter: makeLimiter({ windowMs: 60_000, max: 60 }),

  // In-game actions bounded by design: each puzzle has 6 rows (6 guesses),
  // reveal-actor fires at most once per row. 30/min covers several games
  // worth of rapid-fire legitimate play while blunting brute-force
  // guess-scanning of the title space.
  gameActionLimiter: makeLimiter({ windowMs: 60_000, max: 30 }),

  // Stripe checkout-session creation: a real user starts at most one or
  // two checkout attempts per sitting. Tight on purpose — the endpoint
  // most attractive to card-testing scripts, and each call is a billed
  // Stripe API request.
  checkoutLimiter: makeLimiter({ windowMs: 60 * 60_000, max: 5 }),

  // Billing portal session creation — same Stripe-API-abuse concern, one
  // notch looser since legitimate users may open the portal a few times.
  portalLimiter: makeLimiter({ windowMs: 60 * 60_000, max: 10 }),

  // Token-issuing + sends an email via Resend. Already has an in-memory
  // per-email 60s cooldown in billing.js; this adds an IP ceiling so one
  // IP can't cycle through many fake emails to burn email-send quota.
  restoreRequestLimiter: makeLimiter({ windowMs: 60 * 60_000, max: 5 }),

  // /api/og/:code.png does a remote image fetch + canvas render per call —
  // the most CPU/memory-expensive unauthenticated route in the app.
  ogImageLimiter: makeLimiter({ windowMs: 60_000, max: 30 }),

  // Six Degrees' validate-link/hint routes can fall back to a live TMDB
  // call on a graph-coverage miss (unlike other modes' guess routes, which
  // only ever touch this app's own DB) — tighter than gameActionLimiter
  // since a cache-miss hit is a real, billed-adjacent external API call.
  sixDegreesActionLimiter: makeLimiter({ windowMs: 60_000, max: 20 }),

  // Blanket per-IP backstop applied globally in app.js, after the Stripe
  // webhook route so Stripe's own server-to-server calls are never subject
  // to it. Loose on purpose — it's a DoS backstop, not a feature policy.
  globalLimiter: makeLimiter({ windowMs: 60_000, max: 300 }),

  // Feedback board: creating a suggestion is the real spam surface here
  // (public, anonymous, freeform text, and everything lands in the mod
  // queue regardless) -- tight per-IP ceiling.
  feedbackSubmitLimiter: makeLimiter({ windowMs: 60 * 60_000, max: 5 }),

  // Voting is just a per-suggestion boolean toggle, same abuse shape as
  // gameActionLimiter -- loose enough to upvote several ideas in one visit.
  feedbackVoteLimiter: makeLimiter({ windowMs: 60_000, max: 30 }),
};
