# Six Degrees of CastMe — new 4th game mode

## Context

A 4th CastMe mode: connect a start actor to an end actor via a chain of
`actor -> movie -> actor -> movie -> ...` hops, within 6 degrees — Six
Degrees of Kevin Bacon, CastMe-branded. This idea was already sitting in
your own `README.md` as a considered mode. Target ship window: **late
2026/early 2027** — this is the biggest single feature planned this
session, and unlike the other three modes, its hard part isn't game
design, it's data: CastMe's own catalog only stores top-billed cast (~6
actors/movie), which is nowhere near enough for real actor-to-actor
pathfinding — most true short connections run through supporting actors
who simply aren't in this database. Building a real graph is a genuine new
data investment, not a reuse of anything existing, though it does directly
extend the live TMDB integration (`lib/tmdbClient.js`,
`lib/actorCreditsCache.js`) built earlier this session for Bot Replay.

**Confirmed product decisions** (yours, not re-litigated here):
1. Win condition: connect within 6 degrees, period — no "par" shown to
   players (degrees-used can still be a bragging stat).
2. Input UX: step-by-step validated chain builder — type actor, autocomplete,
   type connecting movie, autocomplete, type next actor... each link
   checked by the server in real time, not one bulk end-of-chain submit.
3. Hints: yes, limited and cost-bearing (Movies-mode-style) — a hint
   reveals one real next connection but costs against your final degree
   count.
4. Cadence: daily-only at launch, matching the other 3 modes. Practice/
   endless mode is an explicit later phase, not v1.

## Architecture fit with existing modes

Each mode owns its own puzzle + stats/games table pair — proven flexible,
not rigid (Connections already uses its own 5-bucket mistake_distribution
instead of Movies/TV's shared 6-guess convention). Six Degrees follows the
same precedent, modeled closest on `connections.js`/`seedConnectionsPuzzles.js`
(the most recently added mode). Entitlements (`lib/entitlements.js`),
archive gating (`lib/dateUtils.js`'s `isWithinFreeWindow`), and admin swap
tooling (`routes/admin.js`, `lib/requireAdmin.js`) all plug in identically
— no new plumbing needed there. `GameHub.jsx` is config-driven (additive,
one new `GAMES` entry + a `kind` branch); `App.jsx` is NOT generic — it
hardcodes `activeTab === "movies"|"tv"|"connections"` at 30+ separate call
sites (confirmed via grep), and `routes/og.js` (share-card images) branches
per mode the same way. Both need a real, if mechanical, 4th-arm sweep —
budget this as genuine engineering time, not an afterthought.

## The hard part: building a real actor-connectivity graph

Bot Replay's `actorCreditsCache.js` already caches actor → full filmography
(one direction, ~24 actors so far, from this session's testing) — directly
reusable as-is for this feature's "actor → movies" edge, just run at much
larger scale. What's missing entirely is the reverse edge: movie/show →
full cast (not top-6). Building this is the real work:

**Bounding the graph — the inclusion rule is OR, not AND.** A credit stays
in the graph if EITHER the actor is notable on their own OR the
movie/show is notable on its own — not requiring both. This is what keeps
a famous actor's obscure early role connectable (the actor carries it) and
a famous film's lesser-known cast member connectable (the film carries
it), while still cutting the truly disposable stuff (an unknown actor in
an unknown direct-to-video title, where neither side of the credit gives
a player any real chance of recognizing it). Concretely: keep a credit if
`actor.popularity >= ACTOR_FLOOR` OR `title.vote_count >= TITLE_FLOOR`
(thresholds set in Phase 0 against real data, mirroring `seedPuzzles.js`'s
existing `SPICE_FLOOR`/popularity-bucketing pattern).

- **Seed actor pool**: the ~20,000-35,000 distinct actors already in
  `movie_cast`/`tv_show_cast` (good seed — already selection-biased toward
  puzzle-worthy, connector-quality people).
- **Stage 1 (actor → titles)**: run the existing `getActorCredits()` for
  every seed actor — zero new code, just a much larger actor set. Apply
  the OR-notability filter above (mirroring `seedConnectionsPuzzles.js`'s
  existing movie-vs-TV vote-count recalibration for the title side) and
  drop non-scripted TV/non-acting credits. Estimated ~40,000-60,000
  distinct titles surface.
- **Stage 2 (title → full cast)**: the genuinely new direction — for every
  surfaced title, fetch full cast via `/movie/{id}/credits` /
  `/tv/{id}/aggregate_credits` (not called anywhere live today), **capped**
  at ~30-40 cast members per title by billing order (movies) or episode
  count (TV) — uncapped, a long-running procedural's cast would dwarf
  everything else in the graph for near-zero six-degrees value.
- **Do not recurse a 3rd time** in v1 — actors surfacing only via Stage 2
  are graph nodes but their own filmographies aren't fetched (unbounded
  expansion otherwise). Explicit, documented scope cut.
- **Rough estimate**: ~80,000-130,000 TMDB calls total, ~1.5-2M cast-edge
  rows at rest — a large but ordinary Postgres table, nothing exotic. These
  are estimates, not measurements — see Phase 0 below.

**Where the backfill job lives: Node, not the external Python project.**
This is I/O-bound fetch-and-persist plus a graph BFS, not ML/numerical
work. `lib/tmdbClient.js`'s 429-backoff and `actorCreditsCache.js`'s
persistent pending/ok/failed-with-cooldown cache already solve this job's
exact rate-limiting/resumability problem — the actor→filmography half is
reusable with zero changes. Reimplementing in Python means a second
runtime touching the same Postgres DB with logic that will drift from
Node's over time. This also matches the precedent already set this
session (Bot Replay's solver moved into Node once you said you were
"willing to have TMDB integration exist in this backend... to make it
easier to run and function").

## New schema

**Shared graph infrastructure** (generic naming, matches
`actor_filmography_cache`'s pattern):
```sql
CREATE TABLE movie_credits_cache (
  tmdb_id integer NOT NULL,
  media_type text NOT NULL CHECK (media_type IN ('movie','tv')),
  title text, year text, poster_path text, popularity numeric, vote_count integer,
  cast jsonb, -- capped, ordered array of {tmdb_actor_id, name, order}
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','ok','failed')),
  fetched_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tmdb_id, media_type)
);

CREATE TABLE six_degrees_actor_pool (
  tmdb_actor_id integer PRIMARY KEY,
  actor_name text NOT NULL,
  actor_name_normalized text, -- mirrors movies.title_normalized's pattern
  profile_url text, popularity numeric, total_credit_count integer,
  pool_status text NOT NULL DEFAULT 'pending' CHECK (pool_status IN ('pending','ok','failed')),
  included_reason text, -- 'seed' | 'expanded'
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
```

**Per-puzzle tables** (mirrors `connections_puzzles`'s shape):
```sql
CREATE TABLE six_degrees_puzzles (
  id serial PRIMARY KEY,
  game_number integer NOT NULL UNIQUE,
  puzzle_date date NOT NULL UNIQUE,
  start_tmdb_actor_id integer NOT NULL, start_actor_name text NOT NULL, start_profile_url text,
  end_tmdb_actor_id integer NOT NULL, end_actor_name text NOT NULL, end_profile_url text,
  pair_key text UNIQUE, -- normalized sorted pair, prevents exact-pair reuse forever
  canonical_path jsonb NOT NULL, -- server-only reference solution, never sent to client
  shortest_degrees smallint NOT NULL, -- curation-time difficulty bound, never sent to client
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE six_degrees_player_stats (
  anon_id text PRIMARY KEY,
  total_games integer NOT NULL DEFAULT 0, wins integer NOT NULL DEFAULT 0, losses integer NOT NULL DEFAULT 0,
  current_streak integer NOT NULL DEFAULT 0, best_streak integer NOT NULL DEFAULT 0,
  -- index 0-5 = win using that many degrees (1-6), index 6 = loss bucket
  degrees_distribution integer[] NOT NULL DEFAULT '{0,0,0,0,0,0,0}',
  last_game_number integer, updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE six_degrees_player_games (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  anon_id text NOT NULL, game_number integer NOT NULL,
  result text NOT NULL CHECK (result IN ('win','loss')),
  degrees_used smallint NOT NULL, hints_used smallint NOT NULL DEFAULT 0,
  chain jsonb, -- player's actual submitted chain
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (anon_id, game_number)
);

CREATE TABLE six_degrees_archived_player_games (
  id serial PRIMARY KEY, anon_id text NOT NULL, game_number integer NOT NULL, puzzle_date date NOT NULL,
  result text NOT NULL CHECK (result IN ('win','loss')),
  degrees_used smallint NOT NULL, hints_used smallint NOT NULL DEFAULT 0,
  premium boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now()
);
```
Two migration files (shared graph infra; puzzle/stats/games tables),
matching the header-comment style of `1788888889000_add-actor-filmography-
cache.js` and `1783545197000_add-connections-tables.js`.

## Offline puzzle curation

New `backend/scripts/seedSixDegreesPuzzles.js`, structurally close to
`seedConnectionsPuzzles.js` (dry-run flag, rolling-horizon generation,
skip-a-day-don't-abort on exhaustion):
1. **Both endpoints must be notable actors, always** — draw start/end
   candidates only from a high-popularity band of the actor pool (e.g.
   `actor.popularity` above a much stricter floor than the graph-inclusion
   OR-rule used for mid-chain connectors). This is the one place the OR
   rule doesn't apply: the puzzle is actor -> actor, so both ends need to
   be names a player actually recognizes on sight, full stop — it's the
   obscure movies and lesser-known co-stars *in between* that are allowed
   and expected to carry the difficulty (this is a UX call distinct from
   Connections' whole-puzzle tier system, which varies difficulty
   puzzle-wide rather than reserving recognizability for the endpoints).
2. Run a new `lib/graphSearch.js` (BFS over `actor_filmography_cache` ∩
   `movie_credits_cache`) to find the true shortest path.
3. **Difficulty bounding**: reject pairs at 1-2 degrees (boring — direct
   co-stars) or with no path found within a safety margin under 6 (require
   3-5) — leaving headroom for hint costs and for off-canonical-but-valid
   player routes that run one hop longer than the reference solution.
4. **Avoiding reuse**: `pair_key` UNIQUE forever-bans the exact pair; add a
   softer per-actor cooldown (exclude as start-or-end if used within N
   days) since a lifetime actor ban would exhaust the smaller actor pool
   in weeks.
5. `canonical_path`/`shortest_degrees` are stored but never sent to the
   player — needed for admin preview/swap, seeding the hint engine, and
   difficulty auditing (this mode has **no historical win-rate data** to
   calibrate against on day one, unlike Connections' popularity thresholds
   — the stored ground truth is the only lever until real player data
   accumulates).
6. A `--validate`/separate validation script spot-checks stored edges
   against live TMDB and pre-computes shortest-path distributions across a
   large sample to structurally calibrate difficulty before launch — the
   single biggest curation-quality risk unique to this mode.

## Live verification engine

- **Actor search**: `GET /api/six-degrees/search-actors?query=`, modeled on
  `/api/search-movies` — `ILIKE` against a new `actor_name_normalized`
  column + `fuzzyFallback` (`lib/fuzzySearch.js`, reused as-is) on zero
  results. Because the pool is deliberately bounded, add a second-tier
  **live** `tmdbGet('/search/person?query=')` fallback so a real actor
  missing from the pool doesn't dead-end the player — opportunistically
  upsert any live hit into the pool table.
- **Per-link validation**: `POST /api/six-degrees/validate-link
  {fromType, fromId, toType, toId}` — check the persisted graph first, and
  on a miss (which can mean "genuinely wrong" OR "just never fetched"),
  fall back to a **live** TMDB check before returning false — never let a
  gap in the bounded graph alone produce a wrong verdict against a
  correct player answer. Any freshly-fetched edge gets cached for next time.
- **State model**: server stays a pure per-call validator (same posture as
  `connections.js`'s `/guess` route); client owns in-progress chain state,
  same client-authoritative-until-final-record pattern the other 3 modes
  already use.
- New `sixDegreesActionLimiter` in `lib/rateLimiters.js`, tighter than
  `gameActionLimiter` since a live-fallback hit is a real TMDB call.

## Hint system

`POST /api/six-degrees/hint {gameNumber, currentActorId}`:
1. If `currentActorId` is on the stored `canonical_path`, O(1) — next hop
   already known.
2. Off-canonical (expected — a well-connected graph has many valid
   routes): bounded BFS from `currentActorId` toward the end actor over the
   persisted graph, capped at `6 - degreesUsedSoFar` remaining hops.
3. **Live TMDB fallback** if the local graph search finds nothing (thin
   coverage around that actor) — re-fetch live, merge, retry.
4. Only if both fail, fall back to revealing the canonical path's step
   regardless of exact position — a hint must **always** be real and
   checkable, never a dead end, since it costs against the score.
5. Cost accounting mirrors Movies mode's reveal-cost model — client tracks
   `hints_used`, folded into `degrees_used` at `apply-result`; no separate
   hint-ledger table, matching Connections' choice not to track
   mistake-by-mistake server state beyond the final distribution bucket.

## Frontend integration

New: `frontend/src/SixDegreesBoard.jsx` (sibling to `GameBoard.jsx`/
`ConnectionsBoard.jsx` — chain builder, hint button, degrees counter,
win/loss screen); `frontend/src/ActorSearchInput.jsx` (extends the
existing debounce→fetch→dropdown pattern already in `GameBoard.jsx`'s
`handleInputChange`); `GameHub.jsx` gets one additive `GAMES` entry + a
`ChainProgressTiles`-style 3rd `kind` branch. The movie-hop half of the
chain builder can reuse `/api/search-movies` as-is.

`App.jsx`'s 30+ hardcoded `activeTab` sites and `routes/og.js`'s per-mode
branching both need a real 4th-arm sweep — budget as genuine time, and
note a few sites (archive-modal payload wiring, puzzle-fetch dispatch)
need actual new handler logic rather than a reused ternary arm, since
Six Degrees' archive/apply-result shapes (degrees/hints) differ from
mistakes/attempts.

## Phased rollout (targeting late 2026/early 2027)

- **Phase 0 — De-risking spike (~3-4 weeks)**: pull filmographies for a
  few hundred sample actors, measure real average titles/actors surfaced,
  replace this doc's estimates with real numbers before committing to the
  full backfill's budget. **Biggest schedule risk**: if real numbers run
  meaningfully bigger than estimated, that's found here, not mid-backfill.
- **Phase 1 — Graph backfill + schema (~6-8 weeks, long pole)**:
  migrations, `movieCastCache.js`, `buildSixDegreesGraph.js` (checkpointed,
  resumable), run the real backfill (days of wall-clock time under rate
  limits — budget calendar time separately from engineering time),
  build/test `graphSearch.js`.
- **Phase 2 — Curation tooling + data-quality validation (~4-6 weeks, the
  other long pole)**: `seedSixDegreesPuzzles.js`, structural difficulty
  calibration via large-sample shortest-path distributions (no historical
  win-rate data exists yet, unlike Connections), spot-check graph
  correctness, pre-generate a rolling horizon of puzzles ahead of launch.
- **Phase 3 — Live verification + hints (~4-5 weeks, can overlap Phase 2's
  tail)**: `routes/sixDegrees.js` (puzzle fetch, validate-link, hint,
  stats, apply-result, archive, admin preview/swap), actor search with
  live fallback, rate limiter, route tests.
- **Phase 4 — Frontend (~4-6 weeks, can start once Phase 3's contracts are
  stable, against a small seeded test pool rather than waiting on the full
  backfill)**: board, actor search input, hub tile, the full `App.jsx`
  sweep, `og.js`'s 4th arm, how-to-play content.
- **Phase 5 — Soft launch (~3-4 weeks)**: small beta cohort, small curated
  puzzle set, monitor real win-rate to recalibrate Phase 2's structural
  bounds, watch for "hint found no path" as a signal of undercovered graph
  regions needing targeted follow-up expansion.
- **Phase 6 — Full launch (~2-3 weeks)**: roll out to everyone, add to
  `GameHub` generally, extend admin analytics to the new mode.

**Total: roughly 9-12 months** given the two acknowledged long poles
(backfill scale/runtime uncertainty, and difficulty calibration having no
historical data to lean on) plus ordinary engineering overhead — consistent
with a late-2026/early-2027 ship if Phase 0 starts now.

## Verification (per-phase, not all up front)
- Phase 0: report real measured actor/title/cast-row averages vs. this
  doc's estimates before Phase 1 is greenlit.
- Phase 1: `graphSearch.js` unit tests against a small known hand-built
  graph fixture; spot-check a sample of cached edges against live TMDB.
- Phase 2: run the curation script, manually play through a sample of
  generated puzzles to confirm they feel right (not trivial, not
  impossible), confirm `pair_key` uniqueness holds under scale.
- Phase 3: route tests mirroring `backend/routes/__tests__/` conventions;
  curl-test validate-link/hint against both graph-covered and
  intentionally-uncovered real connections to confirm the live fallback
  actually saves a correct answer from being rejected.
- Phase 4: full manual playthrough in-browser, `npx eslint` on all new/
  changed frontend files, confirm the hub tile and all 3 existing modes
  still work unaffected by the `App.jsx` sweep.
- Phase 5: real win-rate/hint-failure monitoring against the soft-launch
  cohort before Phase 6's full rollout.
