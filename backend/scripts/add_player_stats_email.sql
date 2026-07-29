-- Adds the email column needed for Stripe checkout + the cross-device
-- "restore my premium" flow. player_stats.premium and .stripe_customer_id
-- already exist (unused until now); this is the one missing piece.

ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS email text;

-- Speeds up the restore-request lookup (find a premium row by email).
CREATE INDEX IF NOT EXISTS idx_player_stats_email ON player_stats (email);
