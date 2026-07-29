// index.js — the actual process entry point. Everything that shouldn't
// happen when a test requires the app (binding a port, scheduling the
// cron job) lives here, not in app.js.

// Render's outbound network has no IPv6 route, but Supabase's pooler
// hostname resolves to both an A and AAAA record -- Node 18+'s default DNS
// ordering can hand back the IPv6 address first, and the raw `pg` Pool
// (used only by the Six Degrees puzzle generator's direct-SQL BFS queries,
// routes/admin.js's getSixDegreesPgPool) then fails with ENETUNREACH trying
// to reach it. Every other DB access in this app goes through the Supabase
// JS client over HTTPS, which is unaffected -- this is the one raw TCP
// connection in the codebase. Forcing IPv4-first resolution process-wide
// fixes it without disabling IPv6 entirely.
require("dns").setDefaultResultOrder("ipv4first");

const app = require("./app");

const PORT = process.env.PORT || 3001;

// ---------- Daily cron — fires every hour, sends to subs where local time = 9am ----------
require("./cron/dailyReminder").start();

// ---------- Bot Replay cache warm — pre-computes today's live bot paths ----------
require("./cron/warmBotPaths").start();

app.listen(PORT, () => {
  console.log(
    `[server-start] Backend listening on http://localhost:${PORT} at ${new Date().toISOString()}`
  );
});
