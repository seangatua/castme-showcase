// seedPuzzles.js
require("dotenv").config();
const { Pool } = require("pg");

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

// How many days into the future to guarantee puzzles for
const HORIZON_DAYS = parseInt(process.env.PUZZLE_HORIZON_DAYS || "60", 10);

// --- date helpers (UTC) ---

function stripToUtcMidnight(date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

function addUtcDays(date, days) {
  const d = new Date(date.getTime());
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}

function toDateStr(date) {
  return date.toISOString().slice(0, 10); // YYYY-MM-DD
}

async function main() {
  const todayUtc = stripToUtcMidnight(new Date());

  // 1) Get the last existing puzzle
  const { rows: lastRows } = await pool.query(
    `SELECT puzzle_date, game_number
     FROM puzzles
     ORDER BY puzzle_date DESC
     LIMIT 1`
  );

  let nextGameNumber;
  let nextDate;

  if (lastRows.length === 0) {
    // no puzzles yet → start today, game #1
    nextGameNumber = 1;
    nextDate = todayUtc;
  } else {
    const last = lastRows[0];
    const lastDate = stripToUtcMidnight(new Date(last.puzzle_date));
    nextGameNumber = last.game_number + 1;
    nextDate = addUtcDays(lastDate, 1);

    // If last puzzle was in the past and you didn't seed for a while,
    // skip forward so we start at today, not at a stale date.
    if (nextDate < todayUtc) {
      nextDate = todayUtc;
    }
  }

  const horizonEnd = addUtcDays(todayUtc, HORIZON_DAYS);

  // 2) Determine which movies are already used in puzzles
  const { rows: usedRows } = await pool.query(
    `SELECT movie_id FROM puzzles`
  );
  const usedMovieIds = new Set(usedRows.map((r) => r.movie_id));

 // popularity_score (TMDB's recency-weighted buzz metric), not vote_count
  // (lifetime vote accumulation), is what actually predicts win rate here —
  // measured directly against real player_games results: <3 popularity wins
  // 35% of the time, 3-8 wins 57%, 8-20 wins 72%, 20+ wins 81%. vote_count
  // alone routinely misclassified real blockbusters (X-Men, Jurassic Park
  // III) as "core" while they scored under 1.0 popularity and played niche.
  //
  // CORE_FLOOR is set at 3, not higher, because supply doesn't support more:
  // only ~100 unused movies clear popularity>=8, a few months of runway at
  // one puzzle/day. ~700+ clear popularity>=3. The <3 tier is specifically
  // the worst offender (35% win rate) so it's the one capped as "spice";
  // 3-8 ("niche", 57%) is grouped into core since it's not catastrophic and
  // the pool needs the volume. Import more high-popularity movies to raise
  // CORE_FLOOR safely later.
  const CORE_FLOOR  = 3;     // popularity_score — excludes only the worst "very niche" tier
  const SPICE_FLOOR = 500;   // vote_count — basic data-quality floor only
  const SPICE_RATIO = 0.15;  // cap the <3-popularity tier at ~15% of puzzles

  const { rows: movieRows } = await pool.query(
    `SELECT id, title, vote_count, top_cast_pop, popularity_score FROM movies
    WHERE vote_count >= $1
    ORDER BY random()`,
    [SPICE_FLOOR]
  );

  const fresh = movieRows.filter((m) => !usedMovieIds.has(m.id));
  const core  = fresh.filter((m) => m.popularity_score >= CORE_FLOOR);
  const spice = fresh.filter((m) => m.popularity_score <  CORE_FLOOR);

  // Interleave: mostly core, a controlled sprinkle of spice, shuffled so it's
  // not predictable and never front-loads all the bangers then decays.
  const unusedMovies = [];
  let ci = 0, si = 0;
  while (ci < core.length || si < spice.length) {
    const wantSpice = Math.random() < SPICE_RATIO;
    if (wantSpice && si < spice.length) unusedMovies.push(spice[si++]);
    else if (ci < core.length) unusedMovies.push(core[ci++]);
    else if (si < spice.length) unusedMovies.push(spice[si++]);
  }

  console.log(`Pool: ${core.length} core + ${spice.length} spice (floor ${SPICE_FLOOR}, core ${CORE_FLOOR})`);

  if (unusedMovies.length === 0) {
    console.log("No unused movies left to create puzzles from.");
    await pool.end();
    return;
  }

  let created = 0;
  let movieIdx = 0;

  while (
    movieIdx < unusedMovies.length &&
    nextDate <= horizonEnd
  ) {
    const movie = unusedMovies[movieIdx++];
    const dateStr = toDateStr(nextDate);

    // Double-check we’re not colliding with an existing date
    const existing = await pool.query(
      `SELECT 1 FROM puzzles WHERE puzzle_date = $1::date`,
      [dateStr]
    );
    if (existing.rows.length > 0) {
      console.log(`Skipping ${dateStr}, puzzle already exists.`);
      nextDate = addUtcDays(nextDate, 1);
      continue;
    }

    await pool.query(
      `INSERT INTO puzzles (puzzle_date, game_number, movie_id)
       VALUES ($1::date, $2, $3)`,
      [dateStr, nextGameNumber, movie.id]
    );

    console.log(
      `Created puzzle #${nextGameNumber} for ${dateStr} — movie ${movie.id} (${movie.title})`
    );

    created++;
    nextGameNumber++;
    nextDate = addUtcDays(nextDate, 1);
  }

  console.log(`Done. Created ${created} new puzzles.`);
  await pool.end();
}

main().catch((err) => {
  console.error("Error seeding puzzles:", err);
  process.exit(1);
});
