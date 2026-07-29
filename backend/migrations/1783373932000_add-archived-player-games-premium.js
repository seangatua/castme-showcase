// Retroactive migration for backend/scripts/add_archived_player_games_premium.sql,
// already applied against production — see migrations/README.md.
exports.up = (pgm) => {
  pgm.sql(`
-- Adds a premium flag to archived_player_games so archive-replay activity can
-- be split between paying subscribers and free players (grandfathered
-- archive_access or within the free 3-day window).
ALTER TABLE archived_player_games ADD COLUMN IF NOT EXISTS premium boolean DEFAULT false;
  `);
};

exports.down = (pgm) => {
  // No down migration for retroactively-adopted history — see README.
};
