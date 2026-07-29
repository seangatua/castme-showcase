// Six Degrees of CastMe -- new 4th mode. Follows the existing per-mode
// pattern (own puzzle table + own stats/games table pair, same shape as
// connections_puzzles/connections_player_stats/connections_player_games)
// rather than extending any shared table -- proven flexible precedent,
// not a rigid one (Connections already uses its own 5-bucket
// mistake_distribution instead of Movies/TV's 6-guess convention).
//
// Accessibility/mastery split (the core design decision): win = ANY valid
// path connecting start_actor to end_actor within 6 degrees -- there is no
// "par" gating the win. `canonical_path`/`shortest_degrees` are the
// precomputed BFS-shortest reference (mirrors the original bot_path
// precompute model: computed once per puzzle at generation time, not
// per-player, since the start/end pair is fixed for the whole day) --
// used server-side only, for the hint engine and post-win grading, never
// sent to the client as a target to hit.
exports.up = (pgm) => {
  pgm.sql(`
CREATE TABLE IF NOT EXISTS six_degrees_puzzles (
  id serial PRIMARY KEY,
  game_number integer NOT NULL UNIQUE,
  puzzle_date date NOT NULL UNIQUE,
  start_tmdb_actor_id integer NOT NULL,
  start_actor_name text NOT NULL,
  start_profile_url text,
  end_tmdb_actor_id integer NOT NULL,
  end_actor_name text NOT NULL,
  end_profile_url text,
  -- normalized "lower actor id - higher actor id" string, forever-bans an
  -- exact pair from being reused regardless of which end is start/end
  pair_key text NOT NULL UNIQUE,
  canonical_path jsonb NOT NULL, -- server-only reference solution: ordered [{type:'actor'|'film', tmdbId, name}]
  shortest_degrees smallint NOT NULL, -- curation-time difficulty bound + grading reference; never sent to client
  created_at timestamptz NOT NULL DEFAULT now()
);

-- index 0-5 = win using that many degrees (1-6), index 6 = loss bucket --
-- same "loss bucket at the end" convention as guess_distribution/
-- mistake_distribution in the other 3 modes' stats tables.
CREATE TABLE IF NOT EXISTS six_degrees_player_stats (
  anon_id text PRIMARY KEY,
  total_games integer NOT NULL DEFAULT 0,
  wins integer NOT NULL DEFAULT 0,
  losses integer NOT NULL DEFAULT 0,
  current_streak integer NOT NULL DEFAULT 0,
  best_streak integer NOT NULL DEFAULT 0,
  degrees_distribution integer[] NOT NULL DEFAULT '{0,0,0,0,0,0,0}',
  last_game_number integer,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS six_degrees_player_games (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  anon_id text NOT NULL,
  game_number integer NOT NULL,
  result text NOT NULL CHECK (result IN ('win','loss')),
  degrees_used smallint NOT NULL,
  hints_used smallint NOT NULL DEFAULT 0,
  path jsonb, -- player's actual submitted path (for share-card/review; not backfillable later)
  path_hash text, -- deterministic hash of the path's film+actor id sequence, for rarity lookups
  obscurity_score numeric, -- mean popularity_score across the path's films+actors, computed at apply-result time
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (anon_id, game_number)
);

CREATE TABLE IF NOT EXISTS six_degrees_archived_player_games (
  id serial PRIMARY KEY,
  anon_id text NOT NULL,
  game_number integer NOT NULL,
  puzzle_date date NOT NULL,
  result text NOT NULL CHECK (result IN ('win','loss')),
  degrees_used smallint NOT NULL,
  hints_used smallint NOT NULL DEFAULT 0,
  premium boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Rarity tracking ("only X% of players found this path") -- one row per
-- distinct path ever submitted for a given puzzle, incremented on each
-- matching win. Deliberately keyed by game_number (not a FK to
-- six_degrees_puzzles.id) to match this codebase's existing convention
-- (player_games/connections_player_games both join on game_number, not an
-- internal serial id).
CREATE TABLE IF NOT EXISTS six_degrees_path_frequency (
  id serial PRIMARY KEY,
  game_number integer NOT NULL,
  path_hash text NOT NULL,
  submit_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (game_number, path_hash)
);
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
DROP TABLE IF EXISTS six_degrees_path_frequency;
DROP TABLE IF EXISTS six_degrees_archived_player_games;
DROP TABLE IF EXISTS six_degrees_player_games;
DROP TABLE IF EXISTS six_degrees_player_stats;
DROP TABLE IF EXISTS six_degrees_puzzles;
  `);
};
