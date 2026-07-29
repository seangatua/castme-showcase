// Retroactive migration for backend/scripts/add_connections_tv_support.sql,
// already applied against production — see migrations/README.md.
// Depends on connections_puzzle_movies / connections_puzzle_actors from
// 1783545197000_add-connections-tables.js.
exports.up = (pgm) => {
  pgm.sql(`
-- CastMe Connections — add TV Shows as a second, alternating content type.
-- One puzzle is ever exclusively movies OR exclusively TV — never mixed.
-- Run this once against the DB (mirrors how add_connections_tables.sql was
-- run by hand). Safe to re-run: every statement is idempotent.

ALTER TABLE connections_puzzles
  ADD COLUMN IF NOT EXISTS game_type text NOT NULL DEFAULT 'movie'
    CHECK (game_type IN ('movie', 'tv'));

-- connections_puzzle_movies: movie_id becomes optional, tv_show_id is the
-- TV-day equivalent. Exactly one of the two is set per row, enforced below.
ALTER TABLE connections_puzzle_movies
  ALTER COLUMN movie_id DROP NOT NULL;

ALTER TABLE connections_puzzle_movies
  ADD COLUMN IF NOT EXISTS tv_show_id integer REFERENCES tv_shows(id);

ALTER TABLE connections_puzzle_movies
  ADD CONSTRAINT connections_puzzle_movies_one_content_type
    CHECK ((movie_id IS NOT NULL) <> (tv_show_id IS NOT NULL));

CREATE UNIQUE INDEX IF NOT EXISTS connections_puzzle_movies_tv_show_id_key
  ON connections_puzzle_movies (tv_show_id);

-- connections_puzzle_actors: same treatment.
ALTER TABLE connections_puzzle_actors
  ALTER COLUMN movie_id DROP NOT NULL;

ALTER TABLE connections_puzzle_actors
  ADD COLUMN IF NOT EXISTS tv_show_id integer REFERENCES tv_shows(id);

ALTER TABLE connections_puzzle_actors
  ADD CONSTRAINT connections_puzzle_actors_one_content_type
    CHECK ((movie_id IS NOT NULL) <> (tv_show_id IS NOT NULL));
  `);
};

exports.down = (pgm) => {
  // No down migration for retroactively-adopted history — see README.
};
