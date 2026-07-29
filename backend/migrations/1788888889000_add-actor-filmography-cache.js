// New table: actor_filmography_cache — persistent (survives restarts, shared
// across every puzzle an actor appears in) cache of each actor's TMDB
// filmography, keyed by tmdb_actor_id. Backs the live Bot Replay solver
// (lib/actorCreditsCache.js / lib/botSolver.js) — an actor can recur across
// dozens of puzzles, and a full filmography fetch is the single most
// expensive step in a live solve, so this is a DB-backed cache rather than
// the in-memory TTL caches in lib/ttlCache.js (built for smaller/shorter-
// lived per-request data, not this).
//
// One row per actor; movie_* and tv_* columns are independent (an actor's
// movie_credits lookup can succeed while their tv_credits lookup is still
// pending/failed, and vice versa — fetched from two different TMDB
// endpoints on two different code paths, movie puzzles vs TV puzzles).
// *_status distinguishes 'failed' from 'pending' so a bad/rate-limited
// actor ID isn't re-fetched on every request — see FAILED_RETRY_COOLDOWN_MS
// in lib/actorCreditsCache.js.
exports.up = (pgm) => {
  pgm.sql(`
CREATE TABLE IF NOT EXISTS actor_filmography_cache (
  tmdb_actor_id integer PRIMARY KEY,
  movie_credits jsonb,
  movie_status text NOT NULL DEFAULT 'pending' CHECK (movie_status IN ('pending','ok','failed')),
  movie_fetched_at timestamptz,
  tv_credits jsonb,
  tv_status text NOT NULL DEFAULT 'pending' CHECK (tv_status IN ('pending','ok','failed')),
  tv_fetched_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
  `);
};

exports.down = (pgm) => {
  pgm.sql(`DROP TABLE IF EXISTS actor_filmography_cache;`);
};
