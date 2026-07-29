require("dotenv").config();
const { Pool } = require("pg");

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

// =========================
// CONFIG
// =========================
const START_PUZZLE_DATE = "2026-03-24";
const REBUILD_PUZZLES = false;   // true = truncate and rebuild from start date/today
const SHUFFLE_PUZZLES = true;    // true = randomize eligible show order
const ONLY_FUTURE_DATES = true;  // if true, never seed into past dates

const VOTE_SPICE_FLOOR = 300;    // basic data-quality floor only
const TV_SPICE_RATIO   = 0.30;   // ~30% niche-or-worse, ~70% mainstream+
const EPISODE_CORE     = 200;    // long-runner rescue (procedurals etc.)

// Optional filters
const MIN_CAST_COUNT = 6;
// popularity_score (TMDB's recency-weighted buzz metric) is what actually
// predicts win rate, not vote_count or episode count — see seedPuzzles.js
// for the same fix on the movie side, validated against real player_games
// results. This constant used to be declared and never applied to the query.
const MIN_POPULARITY_SCORE = 10;

// Optional blacklist by exact title
const TITLE_BLACKLIST = [
  // "Some Show Title",
];

// =========================
// HELPERS
// =========================
function stripToUtcMidnight(date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

function addUtcDays(date, days) {
  const d = new Date(date.getTime());
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}

function toDateStr(date) {
  return date.toISOString().slice(0, 10);
}

function shuffleArray(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function normalizeTitle(title) {
  return String(title || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function isBlacklisted(title) {
  const normalized = normalizeTitle(title);
  return TITLE_BLACKLIST.some(
    (blocked) => normalizeTitle(blocked) === normalized
  );
}

function getConfiguredStartDate() {
  if (ONLY_FUTURE_DATES) {
    return stripToUtcMidnight(new Date());
  }
  return stripToUtcMidnight(new Date(`${START_PUZZLE_DATE}T00:00:00Z`));
}

// =========================
// FETCH ELIGIBLE SHOWS
// =========================
async function fetchEligibleShows() {
  const res = await pool.query(
    `
    select s.id, s.title, s.year, s.vote_count, s.popularity_score,
           coalesce(sum(c.total_episode_count), 0) as cast_episode_sum,
           count(c.id) as cast_count
    from tv_shows s
    join tv_show_cast c on c.show_id = s.id
    where s.vote_count >= $1
    group by s.id
    having count(c.id) >= $2
    order by random()
    `,
    [VOTE_SPICE_FLOOR, MIN_CAST_COUNT]
  );

  let shows = res.rows.filter((row) => !isBlacklisted(row.title));

  // Popularity-driven core/spice split, with a long-runner rescue: a show
  // with a huge episode count (procedurals, soaps) can be culturally massive
  // despite unremarkable current TMDB popularity.
  const isCore = (r) => Number(r.popularity_score) >= MIN_POPULARITY_SCORE || Number(r.cast_episode_sum) >= EPISODE_CORE;
  const core  = shuffleArray(shows.filter(isCore));
  const spice = shuffleArray(shows.filter((r) => !isCore(r)));

  const ordered = [];
  let ci = 0, si = 0;
  while (ci < core.length || si < spice.length) {
    if (Math.random() < TV_SPICE_RATIO && si < spice.length) ordered.push(spice[si++]);
    else if (ci < core.length) ordered.push(core[ci++]);
    else if (si < spice.length) ordered.push(spice[si++]);
  }
  return ordered;
}

// =========================
// SEED PUZZLES
// =========================
async function seedTvPuzzles() {
  console.log(`\n🧩 Seeding TV puzzles...`);

  if (REBUILD_PUZZLES) {
    await pool.query(`truncate table tv_puzzles restart identity`);
    console.log(`Cleared existing tv_puzzles`);
  }

  const configuredStartDate = getConfiguredStartDate();

  const { rows: lastRows } = await pool.query(`
    select puzzle_date, game_number
    from tv_puzzles
    order by puzzle_date desc
    limit 1
  `);

  let nextGameNumber;
  let nextDate;

  if (lastRows.length === 0) {
    nextGameNumber = 1;
    nextDate = configuredStartDate;
  } else {
    const last = lastRows[0];
    const lastDate = stripToUtcMidnight(new Date(last.puzzle_date));
    nextGameNumber = Number(last.game_number) + 1;
    nextDate = addUtcDays(lastDate, 1);

    if (ONLY_FUTURE_DATES) {
      const todayUtc = stripToUtcMidnight(new Date());
      if (nextDate < todayUtc) {
        nextDate = todayUtc;
      }
    }
  }

  console.log(`Starting from #${nextGameNumber} on ${toDateStr(nextDate)}`);

  const shows = await fetchEligibleShows();

  if (!shows.length) {
    console.log(`No eligible TV shows found.`);
    return;
  }

  let inserted = 0;
  let skipped = 0;

  for (let i = 0; i < shows.length; i += 1) {
    const show = shows[i];
    const puzzleDate = toDateStr(nextDate);
    const gameNumber = nextGameNumber;

    try {
      const existingDate = await pool.query(
        `select 1 from tv_puzzles where puzzle_date = $1::date limit 1`,
        [puzzleDate]
      );

      if (existingDate.rows.length > 0) {
        skipped += 1;
        console.log(`Skipping ${puzzleDate}, TV puzzle already exists.`);
        nextDate = addUtcDays(nextDate, 1);
        nextGameNumber += 1;
        continue;
      }

      const result = await pool.query(
        `
        insert into tv_puzzles (puzzle_date, game_number, show_id)
        values ($1, $2, $3)
        on conflict (show_id) do nothing
        returning id
        `,
        [puzzleDate, gameNumber, show.id]
      );

      if (result.rowCount > 0) {
        inserted += 1;
        console.log(
          `✅ ${puzzleDate} | #${gameNumber} | ${show.title} (${show.year ?? "?"})`
        );
      } else {
        skipped += 1;
        console.log(`Skipping already-seeded show: ${show.title}`);
      }

      nextDate = addUtcDays(nextDate, 1);
      nextGameNumber += 1;
    } catch (error) {
      skipped += 1;
      console.warn(
        `Failed to seed ${show.title} on ${puzzleDate}: ${error.message}`
      );
      nextDate = addUtcDays(nextDate, 1);
      nextGameNumber += 1;
    }
  }

  console.log(`\nDone. Inserted: ${inserted}, Skipped: ${skipped}`);
}

// =========================
// MAIN
// =========================
async function main() {
  if (!process.env.DATABASE_URL) {
    throw new Error("Missing DATABASE_URL in environment");
  }

  await seedTvPuzzles();
  await pool.end();
}

main().catch(async (error) => {
  console.error(error);
  try {
    await pool.end();
  } catch (_) {}
  process.exit(1);
});