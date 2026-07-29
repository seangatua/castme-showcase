// Six Degrees' map now shows a photo per waypoint (costar headshot, film
// poster) instead of a plain text tag -- profile_path per cast member
// already lives inside the cast_members jsonb blob (no schema change
// needed there), but the FILM's own poster_path was never captured
// alongside the popularity/vote_count/title columns added in
// 1788888894000, so it needs its own column here.
exports.up = (pgm) => {
  pgm.sql(`
ALTER TABLE movie_cast_cache
  ADD COLUMN IF NOT EXISTS poster_path text;
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
ALTER TABLE movie_cast_cache
  DROP COLUMN IF EXISTS poster_path;
  `);
};
