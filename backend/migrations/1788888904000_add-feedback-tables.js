exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE IF NOT EXISTS feedback_suggestions (
      id SERIAL PRIMARY KEY,
      anon_id TEXT NOT NULL,
      text TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE INDEX IF NOT EXISTS feedback_suggestions_status_idx ON feedback_suggestions (status, created_at DESC);

    CREATE TABLE IF NOT EXISTS feedback_votes (
      id SERIAL PRIMARY KEY,
      suggestion_id INTEGER NOT NULL REFERENCES feedback_suggestions(id) ON DELETE CASCADE,
      anon_id TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE (suggestion_id, anon_id)
    );
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP TABLE IF EXISTS feedback_votes;
    DROP TABLE IF EXISTS feedback_suggestions;
  `);
};
