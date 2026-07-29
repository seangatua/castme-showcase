// The result screen's Length/Obscurity/Rarity/Efficiency breakdown was
// only ever populated from the LIVE apply-result response right after a
// win -- reload the page (or revisit from another device) and `grading`
// state has nothing to hydrate from, since existingResult only ever
// carried the bare scalars (degreesUsed/hintsUsed/invalidAttempts/
// efficiencyScore), not the full computed breakdown. Storing the whole
// gradeCompletedPath() result as jsonb means a returning player sees the
// exact same scorecard they got at completion time, not a re-derived
// (and now-stale, since rarity drifts as more players submit) one.
exports.up = (pgm) => {
  pgm.sql(`
ALTER TABLE six_degrees_player_games
  ADD COLUMN IF NOT EXISTS grading jsonb;

ALTER TABLE six_degrees_archived_player_games
  ADD COLUMN IF NOT EXISTS grading jsonb;
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
ALTER TABLE six_degrees_player_games
  DROP COLUMN IF EXISTS grading;

ALTER TABLE six_degrees_archived_player_games
  DROP COLUMN IF EXISTS grading;
  `);
};
