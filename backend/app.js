// app.js — builds and exports the Express app itself, with no side effects
// (no .listen(), no cron start) so it can be required directly by tests
// via supertest without binding a real port or scheduling a real job.
require("dotenv").config();
const Sentry = require("./lib/sentry");

const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const { globalLimiter } = require("./lib/rateLimiters");

const app = express();

// Render terminates TLS and proxies every request through exactly one hop;
// trust that hop so req.ip / X-Forwarded-For reflect the real client IP.
// Required before any rate-limit middleware — express-rate-limit throws
// ERR_ERL_UNEXPECTED_X_FORWARDED_FOR otherwise.
app.set("trust proxy", 1);

// CSP is left off: routes/og.js's /s/:code page ships an inline <script>
// redirect that helmet's default script-src 'self' would silently break.
// Every other helmet protection (frameguard, hsts, noSniff, hidePoweredBy)
// stays on at its default.
app.use(helmet({ contentSecurityPolicy: false }));

app.use(cors());

// ---------- Stripe webhook (must be registered BEFORE express.json() below —
// signature verification needs the exact raw request body, not parsed JSON) ----------
const { webhookHandler: stripeWebhookHandler, router: billingRouter } = require("./routes/billing");
app.post("/api/stripe/webhook", express.raw({ type: "application/json" }), stripeWebhookHandler);

app.use(express.json());

// Blanket per-IP backstop for everything below (route-specific limiters on
// search/guess/checkout/etc. are tighter and applied within their routers).
app.use(globalLimiter);

app.use(require("./routes/health"));

app.use(require("./routes/puzzle"));

// ---------- /api/track ----------
app.use(require("./routes/track"));

// ---------- /api/admin/events ----------
app.use(require("./routes/admin"));

app.use(require("./routes/stats"));
app.use(require("./routes/guess"));
app.use(require("./routes/auth"));

// ---------- /api/push/vapid-public-key ----------
app.use(require("./routes/push"));

app.use(require("./routes/archive"));

app.use(require("./routes/og"));

// ---------- /api/tv/puzzle ----------
app.use(require("./routes/tv"));

// ---------- /api/archive ----------
// ============================================================
// CastMe Connections — 16 actors, group into 4 sets of 4 who
// shared a movie. See backend/scripts/seedConnectionsPuzzles.js
// for how puzzles are generated (drawn from already-played daily
// puzzles, so no spoiler risk and no competition with that pool).
//
// Security note: tier (and movie_id) is the entire answer key for
// this game — a puzzle payload with all 16 actors' tiers attached
// is solved by inspection. Tier is only ever revealed per-guess,
// scoped to the 4 tiles just submitted.
// ============================================================

app.use(require("./routes/connections"));

// ---------- /api/email/subscribe ----------
app.use(require("./routes/email"));

// ---------- CastMe Premium billing (Stripe) ----------
app.use(billingRouter);

// ---------- /api/bot-path ----------
app.use(require("./routes/botPath"));

// ---------- Six Degrees of CastMe ----------
app.use(require("./routes/sixDegrees"));

// ---------- Feedback board ----------
app.use(require("./routes/feedback"));

// 🔍 unknown-route logger
app.use((req, res) => {
  console.log("[unknown-route]", {
    method: req.method,
    url: req.originalUrl,
    time: new Date().toISOString(),
  });

  res.status(404).json({ error: "Route not found" });
});

// Reports any error passed via next(err) that a route didn't already
// catch itself. Must be registered after every route/middleware above.
Sentry.setupExpressErrorHandler(app);

// Final fallback so a route that throws without its own try/catch still
// gets a clean JSON response instead of Express's default HTML error page
// or a hung connection.
app.use((err, req, res, next) => {
  console.error("[unhandled-route-error]", err);
  if (res.headersSent) return next(err);
  res.status(500).json({ error: "Internal server error" });
});

module.exports = app;
