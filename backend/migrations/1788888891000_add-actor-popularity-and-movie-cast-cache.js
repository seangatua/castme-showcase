// Two additions for Six Degrees' pathfinding graph, both extending existing
// patterns rather than inventing new ones:
//
// 1. actor_filmography_cache gets a `popularity` column. Films already have
//    a validated `popularity_score` (movies.popularity_score, used by
//    seedPuzzles.js/seedConnectionsPuzzles.js) -- actors have no equivalent
//    anywhere in this schema. Six Degrees' cast-depth rule needs it ("a
//    high-overall-popularity actor even at low billing" should still be
//    includable), so this adds ONE column to the existing actor cache
//    rather than a new table -- same status/cooldown shape as the
//    movie_credits columns it sits next to.
//
// 2. movie_cast_cache -- the reverse edge (film -> deepened cast) that
//    Bot Replay never needed (it only ever walks actor -> films). One row
//    per film, storing ONLY the Six-Degrees-eligible cast (top ~12 by
//    billing order, OR any actor whose own `popularity` clears a floor
//    even if billed lower -- the "Bettany, Serkis" case: a now-famous name
//    in a small early role) -- not full cast, not top-6. Populated lazily,
//    per-puzzle, at generation time (mirrors actor_filmography_cache's
//    pending/ok/failed/cooldown shape) -- never bulk-backfilled up front.
exports.up = (pgm) => {
  pgm.sql(`
ALTER TABLE actor_filmography_cache
  ADD COLUMN IF NOT EXISTS popularity numeric,
  ADD COLUMN IF NOT EXISTS popularity_status text NOT NULL DEFAULT 'pending' CHECK (popularity_status IN ('pending','ok','failed')),
  ADD COLUMN IF NOT EXISTS popularity_fetched_at timestamptz;

CREATE TABLE IF NOT EXISTS movie_cast_cache (
  tmdb_movie_id integer PRIMARY KEY,
  cast_members jsonb, -- ordered array of {tmdbActorId, name, order, popularity}, already filtered to the deepened rule
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','ok','failed')),
  fetched_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
DROP TABLE IF EXISTS movie_cast_cache;
ALTER TABLE actor_filmography_cache
  DROP COLUMN IF EXISTS popularity,
  DROP COLUMN IF EXISTS popularity_status,
  DROP COLUMN IF EXISTS popularity_fetched_at;
  `);
};
