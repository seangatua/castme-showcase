// Six Degrees' Obscurity grade needs each path film's own popularity/vote
// count -- movie_cast_cache only ever stored cast, not the film's own
// metadata, since /movie/{id}/credits doesn't return it. Switching the
// fetch to /movie/{id}?append_to_response=credits (same pattern already
// used by scripts/importMovies.js) gets both in one call instead of two.
exports.up = (pgm) => {
  pgm.sql(`
ALTER TABLE movie_cast_cache
  ADD COLUMN IF NOT EXISTS popularity numeric,
  ADD COLUMN IF NOT EXISTS vote_count integer,
  ADD COLUMN IF NOT EXISTS title text;
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
ALTER TABLE movie_cast_cache
  DROP COLUMN IF EXISTS popularity,
  DROP COLUMN IF EXISTS vote_count,
  DROP COLUMN IF EXISTS title;
  `);
};
