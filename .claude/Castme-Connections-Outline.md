# CastMe Connections — New Game Mode

## Context

CastMe currently has one core mechanic (guess the movie/show from revealed cast) across two modes (Movies, TV). Retention analysis earlier this session showed the core game's skill ceiling is too narrow for casual/new visitors (win rate scales from 35% on niche movies to 81% on mainstream ones), and cross-mode discovery between Movies/TV is weak (~13% of players ever try both). The plan to fix this discussed several new-feature ideas for virality/addictiveness; **CastMe Connections** (Wordle-Connections-style: 16 actors in a 4x4 grid, group into 4 sets of 4 who shared a movie) was picked as the strongest premium-monetization + engagement-depth candidate, since Connections-style grouping games are one of the most proven daily-puzzle formats that exist, and CastMe's cast data is a natural fit.

**Locked decisions (confirmed with user, not up for relitigating):**
- Daily Connections puzzle is **free** (mirrors Movies/TV exactly: free daily play, premium-gated archive of past puzzles) — this is a virality/acquisition play, not a paywall-everything play.
- **V1 is movies-only** — no TV cast mixed in yet (future phase, like how TV Shows itself was added after Movies proved out).
- Implemented as a **third tab within the existing single-page app** (`activeTab: "movies" | "tv" | "connections"`), not a new route — this app has zero client-side routing (no `react-router-dom`; even `/terms`/`/about` are static files), and the user's own described nav ("Movies | TV | Connections" tabs) already matches the existing tab-switch pattern.
- Puzzles are **pre-generated via an offline script** (mirrors `seedPuzzles.js`), not generated on-demand.

## Supply source — resolved, no reclaim needed

Initial planning assumed Connections would need to draw from the same *unused* movie pool the daily puzzle uses — but that pool is currently fully claimed ~10,000 days out by `seedPuzzles.js`, which would have required deleting far-future production rows to free up.

**Better approach (user's idea, verified against real data): draw only from movies whose daily puzzle date is already in the past** (`puzzles.puzzle_date < CURRENT_DATE` — strictly before today, not just `<=`, so timezone edge cases can't use a puzzle some players haven't played yet). This sidesteps the problem entirely:
- **No spoiler risk** — everyone's already seen that movie as a daily puzzle, so showing its cast together in Connections spoils nothing.
- **No competition with the daily puzzle** for scarce unused inventory — completely separate pool.
- **No data deletion, no `PUZZLE_HORIZON_DAYS` change needed.**

Verified real counts (already-played movies, by tier): purple (<3) 35, blue (3-8) 85, green (8-20) 71, **yellow (≥20) 28**. Yellow is the tightest tier but still covers ~28 days of daily Connections before needing more, and the pool grows by ~1 movie/day as new daily puzzles get played out — supply is self-sustaining, not a fixed/shrinking ceiling.

Connections still needs its **own** "already used in Connections" tracking (`connections_puzzle_movies.movie_id UNIQUE`) so a past-played movie isn't reused across multiple Connections puzzles — but that's the only exclusion needed. No bidirectional patch to `seedPuzzles.js` required.

## Critical security design point

**Never ship an actor's `tier` (or `movie_id`) for all 16 actors in the initial puzzle payload.** Unlike the daily puzzle (where the answer being technically fetchable via devtools isn't very exploitable in normal play), here **tier ≈ movie_id ≈ the entire answer key** — shipping it upfront for all 16 tiles instantly solves the puzzle by inspection. Tier must only be revealed **per-guess, scoped to the 4 tiles just submitted** (needed to build the share-grid client-side from accumulated guess history, and harmless since it doesn't reveal ungrouped tiles). This mirrors how `/api/guess` already keeps today's actual answer server-side and only reveals scoped overlap info per guess — Connections should follow that existing precedent, not NYT's own (looser) approach of shipping the full answer key up front.

**Also must check the full ~6-actor cast pool per movie, not just the chosen 4** — a chosen actor for movie A who *also* (unchosen) appears in movie B's cast within the same puzzle creates a "genuinely true but marked wrong" trap if a player picks that combination. Must be excluded at selection time.

## Data model (new tables — you run the migration yourself, per how DDL has been handled all session)

- `connections_puzzles(id, game_number, puzzle_date, created_at)` — own independent game_number sequence.
- `connections_puzzle_movies(id, connections_puzzle_id, movie_id, tier)` — 4 rows/puzzle, `tier IN ('yellow','green','blue','purple')`, `UNIQUE(movie_id)` is the permanent "used" guarantee.
- `connections_puzzle_actors(id, connections_puzzle_id, tier, movie_id, tmdb_actor_id, actor_name, character_name, profile_url)` — 16 rows/puzzle, **denormalized snapshot** (not an FK-only reference into `movie_cast`, since the movie-import pipeline does DELETE+INSERT on re-import and would silently corrupt a live/archived puzzle otherwise).
- `connections_player_stats(anon_id, total_games, wins, losses, current_streak, best_streak, mistake_distribution[5], last_game_number, updated_at)` — index 0-3 = win-with-N-mistakes, index 4 = loss bucket (directly analogous to `guess_distribution`'s loss-bucket-at-index-6 convention). Premium/archive flags stay on the existing account-wide `player_stats` table, exactly like `getEntitlements()` already treats them regardless of game type.
- `connections_player_games(anon_id, game_number, result, mistakes, solve_order jsonb)` — mirrors `player_games`. Capture `solve_order` from day one even though not surfaced in v1 UI — it can't be backfilled later (same caveat as the `actor_recognitions` backfill), and is the seed for a future premium "your hardest category is usually purple" stat.
- `connections_archived_player_games(id, anon_id, game_number, puzzle_date, result, mistakes, premium, created_at)` — mirrors `archived_player_games` including the `premium` boolean captured at play time.

## Generation algorithm (`backend/scripts/seedConnectionsPuzzles.js`, mirrors `seedPuzzles.js`'s `pg` Pool style)

1. Tiers reuse the exact popularity_score thresholds already validated against real win-rate data this session: purple <3 (35% win rate), blue 3-8 (57%), green 8-20 (72%), yellow ≥20 (81%). This is a good home for the `<3` tier specifically — the daily game caps it at ~15% of puzzles because it plays badly solo, but here it's *intentionally* the hard row.
2. Fetch each tier's eligible pool once per script run (`ORDER BY random()`, excluding both `puzzles.movie_id` and `connections_puzzle_movies.movie_id`), then pop from four pre-shuffled in-memory arrays per day — matches `seedPuzzles.js`'s existing performance pattern.
3. For a candidate movie-quadruple: build a `tmdb_actor_id → tiers-they-appear-in` map across all 4 movies' **full** cast rows (up to ~6 each), mark any id appearing in >1 tier as conflicted, exclude conflicted + no-`tmdb_actor_id` + no-`profile_url` actors, then also drop cross-tier **display-name collisions** (different id, same shown name). If every tier still has ≥4 eligible actors, take the top 4 by billing order per movie — don't intentionally bury actors further, the tier's difficulty already comes from the movie choice itself.
4. If any tier drops below 4 after exclusions, resample all 4 movies for that day (cap ~25-30 attempts/day — cheap since this is an offline batch script). If a day exhausts its budget or a tier pool is fully empty, **skip and log loudly** rather than force a degraded puzzle (mirrors `seedPuzzles.js`'s own `if (unusedMovies.length === 0)` bail-out).
5. Accepted, unfixable risk: a character actor primarily recognized from an unrelated famous role can create an accidental cross-hint. No schema-level fix exists; mitigated only by defaulting to top-billed-4, not digging deeper into each movie's bench.

## Backend API routes (`backend/index.js`, same plain `app.get/post` style, no router files)

- `GET /api/connections/puzzle?day=today|yesterday|YYYY-MM-DD|welcome&anonId=&tz=` — mirrors `/api/puzzle`'s branching exactly, including the `isWithinFreeWindow(date, 3)` + `getEntitlements(anonId).hasArchive` gate for older dates. Response ships 16 `{tmdbActorId, name, characterName, profileUrl}` — **no tier, no movie_id**.
- `POST /api/connections/guess` — body `{anonId, gameNumber, tmdbActorIds: [4]}`. Correct → `{correct:true, tier, movieId, movieTitle, movieYear, posterUrl, tiers:{...4 ids}, characterNames:{...}}`. Wrong → group by movie_id; if any bucket has exactly 3, `oneAway:true`. Wrong response **never** includes movie_id/title, only `{correct:false, oneAway, tiers:{...the 4 submitted}}`.
- `POST /api/connections/reveal-all` — body `{anonId, gameNumber, solvedMovieIds}`, called once on the 4th mistake to populate the loss screen with the remaining unsolved groups' answers.
- `POST /api/connections/stats/apply-result` — body `{anonId, result, mistakes, gameNumber, solveOrder}`. Structurally identical to `/api/stats/apply-result`: upsert stats, upsert game history (`onConflict: "anon_id,game_number"`), same `skippedDay` streak-reset check against `last_game_number`.
- `GET /api/connections/stats?anonId=` — mirrors `/api/stats`; attaches `premium`/`archive_access`/`hard_mode_access` from the existing `player_stats` table (not duplicated), `has_played_archive` from `connections_archived_player_games`.
- `GET /api/connections/archive` — mirrors `/api/archive` but returns **only** `[{gameNumber, date}]`, deliberately omitting movie titles (unlike the existing archive list) since one call here would otherwise leak dozens of days' full answer keys at once.
- Admin (`requireAdmin`): `GET /api/admin/connections/puzzles`, `GET /api/admin/connections/puzzle?date=` (full reveal for manual QA before a day goes live — important given the character-actor cross-hint risk), `POST /api/admin/connections/puzzles/swap` mirroring the existing swap route.

## Frontend structure

**Header toggle → 3-way segmented control.** The current toggle is one `<button>` flipping between exactly 2 states. Replace with three explicit pill buttons (film / TV / a simple grid icon, same inline-SVG 16x16 `strokeWidth:1.5` style as existing icons), each setting `activeTab` directly with an active-state highlight — extends the existing `.mode-tv`/`.mode-movies` class-on-`.app` pattern with a third `.mode-connections`.

**Audit the ~12 binary ternaries in shared header chrome** that currently assume exactly two modes (e.g. `activeTab === "tv" ? tvArchiveMode : archiveMode`, `activeTab === "tv" ? tvTodayFinished : todayFinished`) — most should simply be guarded off for Connections (`&& activeTab !== "connections"`) since it has its own archive/finished/results chrome, not the shared streak banner. The actual game-content blocks are already clean top-level `{activeTab === "movies" && (...)}` siblings, so `{activeTab === "connections" && <ConnectionsBoard .../>}` slots in with zero risk there — the ternary audit is the real (small but real) migration work.

**New `ConnectionsBoard.jsx`** (new file), prop shape mirrors `GameBoard`'s existing signature (`puzzle`, `isArchiveMode`, `isPremium`, `storagePrefix`, `onGameFinished`, `onPremium`, `onSwitchMode`):
- State: `order` (shuffled once client-side, persisted to `localStorage["casted-connections-v1-{gameNumber}"]` for reload-resume, same convention as `attemptStates`), `selectedIds` (Set, cap 4), `lockedGroups`, `mistakes` (0-4), `guessHistory` (sole source for the share grid — built from each guess response), `status`.
- Interaction: tap toggles selection (5th tap while full = no-op + shake) → Submit at exactly 4 → `POST /api/connections/guess` → correct animates into a locked row (reuse existing `.flip-card` transform machinery) and shrinks the remaining grid; wrong shakes (+ "One away…" toast reusing existing toast-pop CSS if applicable) and increments mistakes; 4th mistake → `status:"lost"`, call `/api/connections/reveal-all`, then `onGameFinished` → apply-result.
- `ArchiveModal` needs no structural change — already takes a generic `fetchFn`/`storagePrefix`, just pass `fetchConnectionsArchive`. `PremiumModal` needs one more `PLANS_COPY` entry.

## Scoring model

No "guesses 1-6" analog — win mistake count is always 0-3, loss is the 4th mistake. `mistake_distribution[5]` mirrors `guess_distribution`'s bucket-count shape (index 4 = loss, same idea as index 6 in the existing table) — the existing stats-modal bar chart component can be reused near-verbatim, just relabeled.

## Share mechanic

Reuses the existing `handleShareResult` native-share → clipboard-image → clipboard-text fallback chain, extended with a Connections branch and a new grid-builder: one row per submitted guess (in order), each square colored by that tile's tier (`guessHistory[i].tiers`) — solid color = correct, mixed = a wrong/mistake guess. On a loss, the grid just reflects whatever was actually attempted, no synthetic rows (mirrors NYT's own behavior).

## Phased build order

1. **Phase 0 (blocking)** — resolve the supply reclaim above; re-count real inventory after; run the generation algorithm as a throwaway script against real data for ~60-90 simulated days to measure resample rate and tier exhaustion before committing to daily cadence.
2. **Phase 1** — schema migration + `seedConnectionsPuzzles.js`, patch `seedPuzzles.js`'s exclusion query bidirectionally, generate a real batch, manually QA a sample via the admin reveal route.
3. **Phase 2** — backend API routes, curl-tested end-to-end against seeded data before any frontend work.
4. **Phase 3** — `ConnectionsBoard`, 3-way header toggle, ternary audit.
5. **Phase 4** — stats + share polish (mistake-distribution chart, share grid, lock-in animations).
6. **Phase 5** — soft launch behind `isPreviewMode`/admin-key, monitor completion rate and "one-away" complaint rate as a signal the character-actor cross-hint risk is materializing in practice.

## Critical files
- `backend/scripts/seedPuzzles.js` — needs the bidirectional exclusion patch
- `backend/scripts/seedConnectionsPuzzles.js` — new
- `backend/index.js` — new routes
- `frontend/src/App.jsx` — 3-way toggle, ternary audit, new tab wiring
- `frontend/src/ConnectionsBoard.jsx` — new
- `frontend/src/ArchiveModal.jsx` — reused as-is via props
- `frontend/src/PremiumModal.jsx` — one new `PLANS_COPY` entry
- `frontend/src/api.js` — new client functions
