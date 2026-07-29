
Short answer:

* **V1**: keep everything **local-only** (which you already basically have).
* **V2**: add **optional Supabase Auth + cloud stats**, and **merge local → cloud** when they sign up/log in.
* **Account is NOT “stored on the device”** — Supabase is the source of truth. The device just has:

  * local stats
  * an auth session/token so you know who they are.

Let’s break it down clean.

---

## V1 – Local stats only (what you already have)

Right now in your code you’ve got:

* `STATS_KEY = "casted-stats-v1"`
* Stats object with:

  * `totalGames`
  * `wins`
  * `losses`
  * `currentStreak`
  * `bestStreak`
  * `totalGuessesOnWins`
* You’re already reading/writing that to `localStorage`.

To hit your V1 list:

> • Games played
> • Current streak
> • Best streak
> • Win rate
> • Average guesses
> • Guess distribution

All of that can be computed from:

* A slightly richer stats object:

  * `guessDistribution: [count_1, count_2, count_3, count_4, count_5, count_6, count_fail]`
* And what you already track (`wins`, `totalGames`, `totalGuessesOnWins`).

**Design for V1 (no backend needed yet):**

* Stats modal reads from `localStorage`.
* If nothing in storage → show zeros / “No games played yet”.
* Keep using that `casted-stats-v1` key — good for future migration.
* Show a tiny line at the bottom:

  > “Stats are stored on this device only.”

Ship that. Done.

---

## V2 – Supabase Auth + cloud stats + merge

Now we layer the real stuff.

### 1. What “account” actually is

You **do not** manually “store the account on the device”.

You let **Supabase Auth** do this:

* User signs up or logs in (email/password or OAuth later).
* Supabase creates a **user** in `auth.users`.
* The `supabase-js` client stores the **session** (access/refresh token) in localStorage for you.
* You call `supabase.auth.getUser()` to know who they are.

The **profile + stats** live in **your own tables** in Supabase, keyed by `user_id`.

### 2. Suggested DB schema (Supabase)

**`profiles` table**

* `id uuid primary key` (matches `auth.users.id`)
* `email text` (optional mirror)
* `username text` (for future)
* `created_at timestamp`
* `updated_at timestamp`

**`user_stats` table** (aggregated stats per user)

* `user_id uuid primary key`
* `total_games int`
* `wins int`
* `losses int`
* `current_streak int`
* `best_streak int`
* `total_guesses_on_wins int`
* `guess_distribution int[]` (7-length array: indices 1–6 guesses, 7 = fail)
* `updated_at timestamp`

**Optionally**: `user_games` (one row per finished game, useful for anti-cheat + richer stats)

* `id uuid pk`
* `user_id uuid`
* `game_number int`
* `won boolean`
* `guesses_used int` (null if loss)
* `played_at timestamp`
* unique constraint on (user_id, game_number)

You can add RLS so each user can only see/update their own row.

### 3. How the flow works

#### a) Anonymous user, no account

* They play → you update local stats (like now).
* Stats modal reads from localStorage only.
* CTA in modal:

  > “Create an account to back up your streaks and sync across devices.”

Backend *does nothing* for them yet.

#### b) User clicks “Sign up / Log in”

1. User signs up / logs in via Supabase Auth (email).
2. On success, you now have a `user` object.
3. You call your own helper: `syncStatsWithSupabase(localStats)`.

Pseudo-flow:

```ts
// after login
const { data: { user } } = await supabase.auth.getUser();
if (user) {
  const local = loadLocalStats(); // from STATS_KEY
  await syncStatsWithSupabase(user.id, local);
}
```

**`syncStatsWithSupabase` logic:**

* Fetch existing `user_stats` row for that user.
* If none:

  * **Create** it with the local stats. This is their seed.
* If it exists:

  * Decide merge policy:

    * Easiest: trust the cloud and **ignore local** (offer manual “import this device” button).
    * Slightly smarter:

      * `total_games = max(remote.total_games, local.total_games)`
      * `best_streak = max(remote.best_streak, local.best_streak)`
      * `guess_distribution = remote + local` (but risk double-count if same days).
  * Real pro version: if you track `user_games`, send up per-game results from local and dedupe by (user_id, game_number).

After syncing:

* Stats modal shows data from **remote** if logged in, **local** otherwise.

#### c) After each game (user is logged in)

When they finish a puzzle:

* Always update **localStorage** (so stats still work offline).
* If logged in:

  * Update `user_stats` row via Supabase.
  * Optionally insert into `user_games`.

That keeps:

* Local stats = offline backup.
* Cloud stats = source of truth for leaderboards, cross-device, etc.

### 4. Stats modal behavior in V2

Inside the modal:

* If **not logged in**:

  * Show stats from local.
  * Show a badge: “Not synced – stored on this device only.”
  * Button: “Create account to sync & back up.”

* If **logged in & synced**:

  * Show stats from Supabase.
  * Suffix: “Synced as [email].”
  * Button: “Sign out” or “Manage account”.

---

## V3 – Extra ideas (where this can really go)

Once V2 exists (auth + cloud stats), you can get spicy:

### A. Leaderboards

* **Global leaderboards**:

  * Longest current streak
  * All-time best streak
  * Most games completed
* **Daily streak leaderboard** for today’s puzzle: who got it in 1,2,3,4 guesses.
* You can bucket by:

  * last 7 days
  * last 30 days
  * all time

### B. “Season passes” / seasons

* Split the year into “seasons” (e.g., monthly, quarterly).
* Show **Season X stats** separate from lifetime:

  * games played this season
  * win rate this season
  * best streak this season
* Reset seasonal leaderboards periodically while keeping lifetime stats.

### C. Badges & achievements

Give people dopamine:

* “First Win”
* “Perfect 1-guess”
* “3-day streak”, “7-day streak”, “30-day streak”
* “Genre specialist” (if you tag puzzles by genre and they crush a specific one)
* “Flawless:” X wins in a row without maxing guesses.

Badges live in another table:

* `user_badges` (user_id, badge_id, unlocked_at)

### D. Deeper analytics for the player

Inside stats modal:

* Heatmap of **how often they use each guess count**.
* Chart of their streak history over time.
* Genre breakdown:

  * best performance on rom-com vs horror vs blockbuster.
* “Your typical performance” summary:

  * e.g., “You usually solve it in 3–4 guesses.”

### E. Social layer

Not day one, but:

* “Friend code” to add friends.
* “Friends leaderboard” tab in Stats modal.
* Private rivalries:
  “You vs [friend], last 7 days: 5 vs 3 wins.”

---

## What you should do *right now*

Given where you are:

1. **Lock in V1** (local stats – you basically have it):

   * Make sure stats modal cleanly shows:

     * games played
     * current streak
     * best streak
     * win rate
     * average guesses
     * guess distribution
   * Add the line: “Stats are stored locally on this device.”

2. **Design V2 schema + flows** (don’t code yet, just decide):

   * `profiles`, `user_stats`, maybe `user_games`.
   * Decide **merge policy** for “first login on a device with existing stats”.
   * Decide that **remote is source of truth** once a user is logged in.

3. When you’re ready to wire Supabase Auth:

   * Add sign-in button to header or stats modal.
   * On login → call `syncStatsWithSupabase`.

