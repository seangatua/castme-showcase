// Retroactive migration for backend/scripts/add_normalized_title_search.sql,
// already applied against production — see migrations/README.md.
exports.up = (pgm) => {
  pgm.sql(`
-- Punctuation-insensitive title search (hyphens, apostrophes, colons, etc.)
-- so searching "monster in law" finds "Monster-in-Law" and "dont" finds
-- "Don't". Adds a GENERATED column that Postgres keeps in sync
-- automatically on every insert/update — no changes needed to the
-- movie/show import pipeline, no manual backfill logic required.

ALTER TABLE movies ADD COLUMN IF NOT EXISTS title_normalized text
  GENERATED ALWAYS AS (regexp_replace(lower(title), '[^a-z0-9]+', '', 'g')) STORED;

CREATE INDEX IF NOT EXISTS idx_movies_title_normalized ON movies (title_normalized);

ALTER TABLE tv_shows ADD COLUMN IF NOT EXISTS title_normalized text
  GENERATED ALWAYS AS (regexp_replace(lower(title), '[^a-z0-9]+', '', 'g')) STORED;

CREATE INDEX IF NOT EXISTS idx_tv_shows_title_normalized ON tv_shows (title_normalized);
  `);
};

exports.down = (pgm) => {
  // No down migration for retroactively-adopted history — see README.
};
