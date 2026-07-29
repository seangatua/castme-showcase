// Adds a second, popularity-constrained reference path alongside the
// existing unweighted-shortest `canonical_path`. canonical_path is real
// shortest-BFS with arbitrary ("first-seen wins") tie-breaking -- it can
// route through a title nobody's heard of just because that credit came
// back first from TMDB. obvious_path is the same bidirectional BFS run a
// second time, but restricted to mainstream edges only (popular films,
// top-billed actors) -- i.e. "the path an average movie fan would
// actually find." That's the real par for Length/Efficiency/Obscurity
// grading; canonical_path stays as the absolute theoretical-minimum
// reference (still useful, just not what a human is expected to hit).
//
// All three nullable: not every actor pair has a mainstream-only route
// within the 6-degree ceiling, in which case grading falls back to
// canonical_path/shortest_degrees.
exports.up = (pgm) => {
  pgm.sql(`
ALTER TABLE six_degrees_puzzles
  ADD COLUMN IF NOT EXISTS obvious_path jsonb,
  ADD COLUMN IF NOT EXISTS obvious_degrees smallint,
  ADD COLUMN IF NOT EXISTS obvious_mean_popularity numeric;
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
ALTER TABLE six_degrees_puzzles
  DROP COLUMN IF EXISTS obvious_path,
  DROP COLUMN IF EXISTS obvious_degrees,
  DROP COLUMN IF EXISTS obvious_mean_popularity;
  `);
};
