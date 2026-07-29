# CASTME

## Daily cast-guessing games — Movies, TV Shows, Connections, and Six Degrees

Guess the movie or show from its cast, one revealed actor at a time. No accounts, no
downloads — just a daily puzzle, browser-based, free to play.

![Six Degrees of CastMe — connecting Michelle Pfeiffer to Cameron Diaz in 2 links](frontend/public/sixdegreeswinstate.png)

---

## Architecture

**Frontend** — React 19 + Vite, one single-page app with no client-side router:
navigation is native `pushState`/`popstate` synced against a plain `activeTab` state
variable, since the whole app is 4 game modes plus a hub, not a general routing
problem. Vitest + React Testing Library for component tests, deployed on Vercel with
Speed Insights/Analytics wired in.

**Backend** — Node/Express, deployed on Render. Nearly every route goes through
Supabase's Postgres client; the one exception is Six Degrees' puzzle generator, which
runs a real bidirectional BFS over a large actor/film graph using raw `pg` (Supabase's
query builder doesn't express that well) with its own Postgres advisory lock so two
concurrent admin "regenerate" calls can't race. Schema changes go through
`node-pg-migrate` — see `backend/MIGRATIONS.md` for how the earliest hand-run `.sql`
files were retroactively folded into that history.

**Content pipeline** — TMDB is the source of truth for cast/credit data, but nothing
in the request path calls TMDB live: every actor/film lookup goes through a
Postgres-backed cache (`actor_filmography_cache`, `movie_cast_cache`) with its own
429-backoff and failed-lookup cooldown, populated by offline import/seed scripts.
Puzzles themselves are curated ahead of time by scripts that pull from real
`player_games` win-rate data to calibrate difficulty tiers, not hand-picked.

**Design pattern that shows up everywhere** — each of the 4 modes owns its own puzzle
+ stats/games table pair rather than sharing one generic schema (Connections has its
own mistake-bucket convention, Six Degrees has no losing state at all). The one thing
that *is* shared across every mode: the answer key is never sent to the client up
front — Connections' tile tiers, Six Degrees' canonical path, and each day's actual
movie/show are all revealed incrementally, server-side, per guess.

**Billing & ops** — Stripe subscriptions with webhook-driven entitlement sync,
cross-device restore via a signed short-lived token (no accounts/passwords), Sentry
error tracking, Resend for transactional email, Web Push for reminders, and an
admin dashboard (analytics, puzzle scheduling, difficulty prediction, feedback
moderation) gated behind a shared admin key — all in this same repo, no separate
internal tool.

**Testing** — Jest + Supertest on the backend (Supabase mocked via a small chainable
fake, see `backend/test/mockSupabase.js`), Vitest + RTL on the frontend, GitHub
Actions CI running both independently so a backend-only change isn't blocked on
frontend and vice versa.

---

## December – June

### V1 (Complete)

- Archive (replay past puzzles)
- TV Shows mode
- Email subscriptions
- Guess logs

## June – August

### V2 (Complete)

- **CastMe Connections** — third daily mode, 16 actors grouped into 4 sets of 4 by
  shared movie/show, alternating movie days and TV days
- **CastMe Premium** — full archive, Hard Mode, Bot Replay, Stats Depth
- Unified reminder system — email or push notification, one prompt instead of two
- Archive-discovery prompt for players who've never tried it
- Full analytics event tracking across all 3 modes (guesses, wins, losses, shares)
- Admin/dev preview tooling — load any future puzzle by date, simulate
  correct/wrong guesses, force win/loss, all gated behind an admin key
- **100 DAU target — reached** (see below)
- **CastMe Hub redesign** — every brand-new visitor now lands on the hub first
  (with a welcome popup to pick a mode) instead of being dropped straight into
  a movie puzzle, so first-time visitors choose their own entry point
- **Six Degrees of CastMe** — fourth mode, connect two actors through a chain
  of shared films, graded on Efficiency (vs. the shortest path) and Obscurity
  (how deep-cut the connections are). Shipped in **Early Access for CastMe
  Premium** (grandfathered and paying), with mid-game restart for players who
  get stuck and post-game restart for a better score; everyone else sees a
  vote-to-unlock prompt ahead of full public launch

## Autumn 2026

### V3 (Planned)

- **Daily posting cadence** (TikTok first) — the main growth lever going into
  autumn. Nothing built this cycle beats consistent content; distribution is the
  bottleneck now, not features.
- **Six Degrees public launch** — move it out of Premium-only Early Access and
  into the main hub for everyone, once early-access play and vote signal say
  it's ready
- **More modes under consideration** (not yet committed):
  - *Reverse CastMe* — given the movie, guess the actor
  - *Higher/Lower* — head-to-head popularity duel between two actors/films
- Backfill Connections' movie-tier supply once more yellow-tier movies get played
  out (currently the tightest constraint on Connections' runway)
- Keep tightening retention loops (reminders, streaks, archive discovery) rather
  than adding surface area — the daily habit is the product

---

## Where DAU is, and where it needs to go

DAU here means unique daily visitors (anyone who loaded a puzzle, tracked via
our analytics events) — not just people who finished a game, which undercounts
real usage. Since launch, DAU has moved in spikes rather than a steady climb —
each one-off content push (notably March and June) bumped the average up for a
month, then decayed back down once the push stopped. July breaks that pattern:
it's averaging **~118 DAU** across its first 18 days, more than double June's
average and the highest of any month on record, without a deliberate daily
push yet — and still climbing, not decaying, as the month goes on.

The V2 goal was **100 DAU** — already cleared in July.

### What autumn should look like

Hitting the autumn goal depends on the daily-posting cadence actually getting
followed through on, not just planned. The reasoning:

- Every prior spike (Mar, Jun) came from *inconsistent* pushes and decayed
  right after. A daily cadence removes the decay between pushes, so instead of
  spike-then-drop, each week should compound on the last — a realistic target
  is DAU somewhere in the low-to-mid hundreds by the end of autumn, not a
  repeat of the spike-and-fade pattern from earlier this year.
- Short-form video is a good match for this game specifically — the reveal
  moment (and now Connections' grid-solve) is inherently postable with no
  extra production, so "daily content" is closer to "daily screenshot" than a
  real production burden.
- The projection is a range, not a promise: the low end assumes no single
  video pops and growth is purely additive from steady posting; the high end
  assumes at least one clip performs the way reveal-based puzzle content
  often does in this niche. A genuine viral hit could blow past the high end
  entirely and just as easily nothing might land for weeks — the range is
  meant to bound the boring case, not predict the exciting one.

The unglamorous takeaway: the game doesn't need more features to hit the next
DAU tier, it needs a posting habit as consistent as the puzzle itself.
