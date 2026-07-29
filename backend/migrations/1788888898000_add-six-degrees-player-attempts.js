// Six Degrees now lets a player start their puzzle over after completing
// it (to chase a better score) -- six_degrees_player_games stays the
// single OFFICIAL row per (anon_id, game_number) used for stats/streaks/
// device-sync (unchanged shape, still one row), but every individual
// completed attempt needs its own durable record so a player can browse
// back through earlier tries via the Path history view. Kept as a
// separate append-only table rather than an array column on the existing
// row -- much simpler to query "attempt N" or "count of attempts so far"
// without loading/rewriting a growing blob every time.
exports.up = (pgm) => {
  pgm.sql(`
CREATE TABLE IF NOT EXISTS six_degrees_player_attempts (
  id serial PRIMARY KEY,
  anon_id text NOT NULL,
  game_number integer NOT NULL,
  attempt_number smallint NOT NULL,
  path jsonb NOT NULL,
  grading jsonb NOT NULL,
  degrees_used smallint NOT NULL,
  efficiency_score numeric NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (anon_id, game_number, attempt_number)
);

CREATE INDEX IF NOT EXISTS six_degrees_player_attempts_lookup
  ON six_degrees_player_attempts (anon_id, game_number);
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
DROP TABLE IF EXISTS six_degrees_player_attempts;
  `);
};
