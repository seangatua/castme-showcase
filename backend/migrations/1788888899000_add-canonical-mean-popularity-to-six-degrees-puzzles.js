// New scoring model: Obscurity is measured against the puzzle's own
// canonical (shortest) path's mean popularity, not the "obvious/mainstream"
// path's -- precomputed once at generation time (mirrors
// obvious_mean_popularity's existing pattern) rather than recomputed live
// on every submission.
exports.up = (pgm) => {
  pgm.sql(`
ALTER TABLE six_degrees_puzzles
  ADD COLUMN IF NOT EXISTS canonical_mean_popularity numeric;
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
ALTER TABLE six_degrees_puzzles
  DROP COLUMN IF EXISTS canonical_mean_popularity;
  `);
};
