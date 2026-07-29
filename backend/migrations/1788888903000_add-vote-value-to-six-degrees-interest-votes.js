// The interest vote used to be a single write-once "I'm interested" signal
// (row exists = voted). Now it's a real yes/no question, and a voter can
// change their mind -- so the row needs to carry which way they voted, not
// just that they voted at all. Every row that already exists predates the
// no option entirely, so it's backfilled as 'yes' (that's what it meant at
// the time).
exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE six_degrees_interest_votes
      ADD COLUMN IF NOT EXISTS vote TEXT NOT NULL DEFAULT 'yes'
      CHECK (vote IN ('yes', 'no'));

    ALTER TABLE six_degrees_interest_votes
      ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    ALTER TABLE six_degrees_interest_votes DROP COLUMN IF EXISTS vote;
    ALTER TABLE six_degrees_interest_votes DROP COLUMN IF EXISTS updated_at;
  `);
};
