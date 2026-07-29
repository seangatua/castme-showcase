exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE feedback_votes
      ADD COLUMN IF NOT EXISTS value SMALLINT NOT NULL DEFAULT 1 CHECK (value IN (1, -1));
  `);
};

exports.down = (pgm) => {
  pgm.sql(`ALTER TABLE feedback_votes DROP COLUMN IF EXISTS value;`);
};
