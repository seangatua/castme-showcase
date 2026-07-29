exports.up = (pgm) => {
  pgm.sql(`
CREATE TABLE IF NOT EXISTS device_redemption_codes (
  id SERIAL PRIMARY KEY,
  anon_id TEXT NOT NULL,
  email VARCHAR(255),
  code VARCHAR(8) NOT NULL UNIQUE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  redeemed_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ DEFAULT NOW() + INTERVAL '24 hours'
);

CREATE INDEX IF NOT EXISTS idx_redemption_code ON device_redemption_codes(code);
CREATE INDEX IF NOT EXISTS idx_redemption_anon_id_email ON device_redemption_codes(anon_id, email);
  `);
};

exports.down = (pgm) => {
  pgm.sql(`DROP TABLE IF EXISTS device_redemption_codes;`);
};