// lib/sentry.js
const Sentry = require("@sentry/node");

// No-ops safely if SENTRY_DSN is unset (e.g. local dev) — the SDK disables
// itself rather than throwing when dsn is undefined. This module is
// required before anything else in index.js so a crash during startup
// itself is still captured.
Sentry.init({
  dsn: process.env.SENTRY_DSN,
  environment: process.env.NODE_ENV || "development",
});

// Systemic safety net: on Express 4, an unhandled async rejection inside a
// route handler doesn't get auto-caught the way it would on Express 5, and
// can otherwise hang the request or crash the process silently. This is
// the net under every route, including any without their own try/catch —
// neither handler exits, so an existing bug can't take the whole server
// down.
process.on("unhandledRejection", (reason) => {
  console.error("[unhandledRejection]", reason);
  Sentry.captureException(reason instanceof Error ? reason : new Error(String(reason)));
});
process.on("uncaughtException", (err) => {
  console.error("[uncaughtException]", err);
  Sentry.captureException(err);
});

module.exports = Sentry;
