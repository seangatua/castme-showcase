# Migrations

Schema changes go through [node-pg-migrate](https://github.com/salsita/node-pg-migrate) now, not hand-run `.sql` files.

## Adding a new schema change

```bash
npm run migrate:create <short-description>
# edit the generated file in this directory (exports.up / exports.down)
npm run migrate:up
```

`migrate:up`/`migrate:down` load `backend/.env` via `-r dotenv/config`, so they pick up `DATABASE_URL` the same way the raw-`pg` scripts in `backend/scripts/` already do.

## History

The 8 migrations dated `1783182097000`–`1783753254000` are a **retroactive** conversion of the ad hoc `backend/scripts/*.sql` files that predate this tooling — they wrap the original SQL verbatim and already ran against production by hand. They have no real `down`. Their ordering is reconstructed from each original file's filesystem mtime (the git history was squashed into a single commit and can't confirm it), so it's replay-safe on a fresh DB but not guaranteed historically exact.

**Before running `migrate:up` against production for the first time**: `node-pg-migrate` will try to apply all 8 as new. Since they already ran, mark them as already-applied instead of re-running them:

```bash
npx node-pg-migrate up --dry-run   # confirm DATABASE_URL points at the right DB first
```

Then, once the empty `pgmigrations` tracking table exists, hand-insert one row per historical migration (filename without `.js`) so `migrate:up` treats them as already applied:

```sql
INSERT INTO pgmigrations (name, run_on) VALUES
  ('1783182097000_add-actor-recognitions', now()),
  ('1783182097001_add-player-stats-email', now()),
  ('1783182097002_fix-swap-puzzles', now()),
  ('1783373932000_add-archived-player-games-premium', now()),
  ('1783375202000_add-difficulty-data-function', now()),
  ('1783545197000_add-connections-tables', now()),
  ('1783624013000_add-connections-tv-support', now()),
  ('1783753254000_add-normalized-title-search', now());
```

From that point on, every new schema change goes through `migrate:create` + `migrate:up` — never a hand-run `.sql` file again.

`backend/scripts/*.sql` is retired for schema changes. The remaining `.js` scripts in `backend/scripts/` (backfill/import/seed) are one-off data operations, not schema migrations, and stay where they are.
