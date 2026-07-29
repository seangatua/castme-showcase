-- Powers the premium "cast-recognition patterns" stat. Append-only log of
-- which actors a player's guess correctly connected to the puzzle, recorded
-- live in /api/guess going forward — there's no historical data to backfill,
-- this only starts accumulating from the day it ships.

CREATE TABLE IF NOT EXISTS actor_recognitions (
  id bigserial PRIMARY KEY,
  anon_id text NOT NULL,
  game_type text NOT NULL DEFAULT 'movie',
  game_number integer,
  actor_tmdb_id integer,
  actor_name text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_actor_recognitions_anon ON actor_recognitions (anon_id);
