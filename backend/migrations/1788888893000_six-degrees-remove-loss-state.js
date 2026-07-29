// Design correction, made before any routes/frontend were built against the
// original schema (1788888892000): Six Degrees has NO loss state. Guesses
// are unlimited -- players keep trying until they connect start_actor to
// end_actor, they always eventually succeed (the accessibility floor).
// What's graded, after the win, is efficiency: how few hops (vs the
// precomputed shortest_degrees) and how few invalid hop-claims it took
// (once a hop is validated and locked in, it's permanent -- no
// backtracking, confirmed) -- plus the separate Obscurity/Rarity axes.
// This is the "any path wins, quality is graded separately" two-tier model.
//
// six_degrees_player_games: drops `result` entirely (every row IS a
// completion, there's nothing else it could be) and the now-inapplicable
// win/loss CHECK constraint; adds `invalid_attempts` (rejected hop claims
// along the way -- the "every dead-end counts" input) and `efficiency_score`
// (the computed combined grade, stored for display/leaderboard reuse).
//
// six_degrees_player_stats: drops `wins`/`losses` (meaningless when every
// completion is definitionally a "win") and replaces the absolute
// 1-6-degrees-plus-loss-bucket `degrees_distribution` (doesn't fit an
// unbounded hop count) with a PAR-RELATIVE 5-bucket distribution: index 0
// = solved exactly at par, 1 = 1-2 over par, 2 = 3-5 over, 3 = 6-10 over,
// 4 = 11+ over par. Adds `best_efficiency_score`. `current_streak`/
// `best_streak` are kept but shift meaning slightly -- a "played today"
// streak (Duolingo-style), not a "won today" streak, since every played
// game completes -- still a legitimate retention mechanic.
exports.up = (pgm) => {
  pgm.sql(`
ALTER TABLE six_degrees_player_games
  DROP COLUMN IF EXISTS result,
  ADD COLUMN IF NOT EXISTS invalid_attempts smallint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS efficiency_score numeric;

ALTER TABLE six_degrees_player_stats
  DROP COLUMN IF EXISTS wins,
  DROP COLUMN IF EXISTS losses,
  ADD COLUMN IF NOT EXISTS best_efficiency_score numeric;

ALTER TABLE six_degrees_player_stats
  ALTER COLUMN degrees_distribution SET DEFAULT '{0,0,0,0,0}';

UPDATE six_degrees_player_stats
  SET degrees_distribution = '{0,0,0,0,0}'
  WHERE array_length(degrees_distribution, 1) != 5 OR degrees_distribution IS NULL;

ALTER TABLE six_degrees_archived_player_games
  DROP COLUMN IF EXISTS result,
  ADD COLUMN IF NOT EXISTS invalid_attempts smallint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS efficiency_score numeric;
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
ALTER TABLE six_degrees_player_games
  ADD COLUMN IF NOT EXISTS result text NOT NULL DEFAULT 'win' CHECK (result IN ('win','loss')),
  DROP COLUMN IF EXISTS invalid_attempts,
  DROP COLUMN IF EXISTS efficiency_score;

ALTER TABLE six_degrees_player_stats
  ADD COLUMN IF NOT EXISTS wins integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS losses integer NOT NULL DEFAULT 0,
  DROP COLUMN IF EXISTS best_efficiency_score,
  ALTER COLUMN degrees_distribution SET DEFAULT '{0,0,0,0,0,0,0}';

ALTER TABLE six_degrees_archived_player_games
  ADD COLUMN IF NOT EXISTS result text NOT NULL DEFAULT 'win' CHECK (result IN ('win','loss')),
  DROP COLUMN IF EXISTS invalid_attempts,
  DROP COLUMN IF EXISTS efficiency_score;
  `);
};
