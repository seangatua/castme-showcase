// Retroactive migration for backend/scripts/add_connections_tables.sql,
// already applied against production — see migrations/README.md.
exports.up = (pgm) => {
  pgm.sql(`
-- CastMe Connections — new game mode. See the plan doc for full design
-- rationale (supply source, security design around tier reveal, etc).
--
-- Connections draws its 4 movies-per-puzzle from ALREADY-PLAYED daily
-- puzzles (puzzles.puzzle_date < CURRENT_DATE), not from the unused/future
-- pool the daily seeder claims — so it needs its own "already used in
-- Connections" tracking (the UNIQUE(movie_id) below) but no changes to
-- puzzles/seedPuzzles.js at all.

CREATE TABLE IF NOT EXISTS connections_puzzles (
  id serial PRIMARY KEY,
  game_number integer NOT NULL UNIQUE,
  puzzle_date date NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 4 rows per puzzle. UNIQUE(movie_id) is the permanent "used in Connections"
-- guarantee — a past-played movie is never reused across Connections puzzles.
CREATE TABLE IF NOT EXISTS connections_puzzle_movies (
  id serial PRIMARY KEY,
  connections_puzzle_id integer NOT NULL REFERENCES connections_puzzles(id) ON DELETE CASCADE,
  movie_id integer NOT NULL REFERENCES movies(id),
  tier text NOT NULL CHECK (tier IN ('yellow','green','blue','purple')),
  UNIQUE (movie_id),
  UNIQUE (connections_puzzle_id, tier)
);

-- 16 rows per puzzle. Denormalized snapshot (actor_name/profile_url copied
-- at generation time), not an FK-only reference into movie_cast — the movie
-- import pipeline does DELETE+INSERT on re-import, which would otherwise
-- silently corrupt a live/archived Connections puzzle.
CREATE TABLE IF NOT EXISTS connections_puzzle_actors (
  id serial PRIMARY KEY,
  connections_puzzle_id integer NOT NULL REFERENCES connections_puzzles(id) ON DELETE CASCADE,
  tier text NOT NULL CHECK (tier IN ('yellow','green','blue','purple')),
  movie_id integer NOT NULL REFERENCES movies(id),
  tmdb_actor_id integer NOT NULL,
  actor_name text NOT NULL,
  character_name text,
  profile_url text,
  UNIQUE (connections_puzzle_id, tmdb_actor_id)
);

CREATE INDEX IF NOT EXISTS idx_cpa_puzzle ON connections_puzzle_actors (connections_puzzle_id);
CREATE INDEX IF NOT EXISTS idx_cpm_puzzle ON connections_puzzle_movies (connections_puzzle_id);

-- Mirrors player_stats. Premium/archive_access/hard_mode_access stay on the
-- existing account-wide player_stats table — getEntitlements() already
-- treats those as account-level, not per-game-type.
CREATE TABLE IF NOT EXISTS connections_player_stats (
  anon_id text PRIMARY KEY,
  total_games integer NOT NULL DEFAULT 0,
  wins integer NOT NULL DEFAULT 0,
  losses integer NOT NULL DEFAULT 0,
  current_streak integer NOT NULL DEFAULT 0,
  best_streak integer NOT NULL DEFAULT 0,
  -- index 0-3 = win with that many mistakes, index 4 = loss bucket
  -- (same "loss bucket at the end" convention as guess_distribution[6])
  mistake_distribution integer[] NOT NULL DEFAULT '{0,0,0,0,0}',
  last_game_number integer,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Mirrors player_games (anon_id, game_number, result, attempts).
CREATE TABLE IF NOT EXISTS connections_player_games (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  anon_id text NOT NULL,
  game_number integer NOT NULL,
  result text NOT NULL CHECK (result IN ('win','loss')),
  mistakes smallint NOT NULL,
  -- Not surfaced in v1 UI, but can't be backfilled later — same caveat as
  -- the actor_recognitions backfill. Seeds a future premium "hardest
  -- category" stat.
  solve_order jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (anon_id, game_number)
);

-- Mirrors archived_player_games (incl. the premium column added this session).
CREATE TABLE IF NOT EXISTS connections_archived_player_games (
  id serial PRIMARY KEY,
  anon_id text NOT NULL,
  game_number integer NOT NULL,
  puzzle_date date NOT NULL,
  result text NOT NULL CHECK (result IN ('win','loss')),
  mistakes smallint NOT NULL,
  premium boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
  `);
};

exports.down = (pgm) => {
  // No down migration for retroactively-adopted history — see README.
};
