# Contributing

The practices below are the payoff of the 2026 hardening pass (Sentry →
code health → testing/CI → security/ops → caching). They're what keeps
new work from reintroducing the problems that pass fixed — codified here
so they're a checklist, not tribal knowledge.

## Workflow

- Work happens on a branch, merged via PR into `master`. CI
  (`.github/workflows/ci.yml`) must pass before merging — two independent
  jobs, frontend and backend, so a backend-only PR isn't blocked on
  frontend and vice versa.
  - The frontend job's `npm run lint` step is currently non-blocking
    (`continue-on-error: true`) because of a pre-existing error backlog in
    `GameBoard.jsx`. Don't add new lint errors on top of it, and feel free
    to fix a few in passing — flip it back to blocking once that backlog
    is clear.
- Once a staging environment exists (second Render service + Supabase
  project, see the hardening plan's Phase 4), verify any change that
  touches a real user flow there before merging to `master`. Until then,
  verify locally the same way Phases 1-5 did: curl the affected backend
  routes directly, or click through the affected flow in a browser for
  frontend changes.

## Tests

- **New backend routes or `lib/` helpers need tests.** Follow the existing
  pattern: pure helpers get a plain Jest test (`lib/__tests__/*.test.js`);
  routes get a `supertest`-driven test (`routes/__tests__/*.test.js`)
  mounting just the router under test, with Supabase mocked via
  `backend/test/mockSupabase.js`'s chainable fake — don't hit a real DB in
  a test.
- **New frontend components need tests** if they're presentational or
  have real logic — Vitest + React Testing Library, see
  `frontend/src/__tests__/`. The one deliberate exception is
  `GameBoard.jsx`: it's structurally verified (scope-leak checked) but not
  unit-tested, since a stateful component that size would need more
  mocking than the component itself. Don't add sprawling new logic
  directly into it — extract a hook or helper first, the same way
  `gameHelpers.js`/`pushHelpers.js` were pulled out, so it stays testable.

## Schema changes

All schema changes go through `node-pg-migrate`, never a hand-run `.sql`
file — see `backend/MIGRATIONS.md`. `npm run migrate:create <name>` →
edit → `npm run migrate:up`, run by hand against the real DB (no CI
migration step exists — this stays a manual, deliberate action).

## New routes: security defaults

- **Rate-limit anything that costs money, sends email, or is
  unauthenticated and expensive.** Add a named limiter to
  `lib/rateLimiters.js` (`makeLimiter({ windowMs, max })`) rather than
  inlining one-off logic — see that file for the existing thresholds and
  their reasoning (search vs. game actions vs. Stripe checkout).
- New routes inherit `helmet` and the global rate-limit backstop
  automatically via `app.js` — no per-route setup needed unless the route
  needs a tighter limit than the 300/min global default.

## Caching

- If a new GET route returns the same response for every caller with no
  auth/entitlement branching, cache the whole response with
  `lib/ttlCache.js`'s `makeCache` (see `routes/archive.js`).
- If a route is per-day but otherwise identical for every caller (like the
  puzzle-of-the-day routes), cache only the DB fetch with `makeKeyedCache`,
  keyed by date — and keep any entitlement/paywall check **outside** the
  cache, evaluated fresh per request. Never cache a response whose content
  depends on the caller's premium status.

## Error visibility

- Every route should have a try/catch that reports to Sentry
  (`Sentry.captureException(err)`) and returns a clean JSON error —
  never let a route hang or crash the process. `app.js`'s global handlers
  (`Sentry.setupExpressErrorHandler`, `unhandledRejection`/
  `uncaughtException`) are a backstop, not a substitute for handling
  errors at the route.

## Scope discipline

- Don't rewrite or restructure code you're not already touching for the
  task at hand. Phase 2 (code-health) worked because every extraction was
  small and independently verified — extract/build, verify, commit, repeat
  — not because it was one big rewrite. Apply the same discipline to new
  features: small, verifiable, reviewable steps over one large PR.
