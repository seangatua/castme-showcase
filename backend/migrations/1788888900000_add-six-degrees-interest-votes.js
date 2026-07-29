exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE IF NOT EXISTS six_degrees_interest_votes (
      id SERIAL PRIMARY KEY,
      anon_id TEXT NOT NULL UNIQUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `);
};

exports.down = (pgm) => {
  pgm.sql(`DROP TABLE IF EXISTS six_degrees_interest_votes;`);
};
