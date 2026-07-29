// seedConnectionsPuzzles.js
//
// Generates daily CastMe Connections puzzles: 4 movies OR 4 TV shows (one
// per difficulty tier — never mixed within a single puzzle), 4 actors each,
// arranged as a 16-tile grid the player groups by shared movie/show.
//
// Movie days and TV days strictly alternate, continuing from whichever
// content type the last-generated puzzle was (or "movie" first if none
// exist yet). If a day's designated content type can't produce a valid
// puzzle (its tier pool is exhausted), that single day is skipped — logged
// loudly — rather than blocking the other content type's days or aborting
// the whole run. A later run can backfill the gap once supply grows.
//
// Supply source: content from ALREADY-PLAYED daily puzzles
// (puzzle_date < CURRENT_DATE), not the unused/future pool the daily
// seeders draw from. This means: no spoiler risk (everyone's already seen
// this movie/show as a daily puzzle), no competition with the daily
// puzzles for scarce unused inventory, and no changes needed to
// seedPuzzles.js / seedTvPuzzles.js. Connections tracks its own "already
// used" set via connections_puzzle_movies.movie_id / .tv_show_id (each
// UNIQUE).
//
// Usage:
//   node scripts/seedConnectionsPuzzles.js            # generate
//   node scripts/seedConnectionsPuzzles.js --dry-run   # log only, no writes

require("dotenv").config();
const { Pool } = require("pg");

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

const DRY_RUN = process.argv.includes("--dry-run");
const HORIZON_DAYS = parseInt(process.env.CONNECTIONS_HORIZON_DAYS || "30", 10);
const MAX_ATTEMPTS_PER_DAY = 30;

// popularity_score thresholds validated against real win-rate data this
// session (movies): <3 -> 35% win rate, 3-8 -> 57%, 8-20 -> 72%, 20+ -> 81%.
// Mapped to NYT's easy(yellow)->hard(purple) convention.
//
// purple/blue boundary raised 3 -> 6 (2026-07-15): live Connections win rate
// was 37% (78/210 games, connections_player_games), well under the ~55%
// target — purple was the outlier tier (35% recognition rate vs 57%+ for
// every other tier) so it's the one adjusted. Pulls the bottom half of the
// old "blue" pool into purple, roughly quintupling purple's candidate supply
// (10 -> 49 in the already-played pool) while leaving blue workable (57 ->
// 18 candidates). Re-check win rate after this batch ships and retune if
// still short of target.
const MOVIE_TIERS = [
  { name: "yellow", min: 20, max: Infinity },
  { name: "green", min: 8, max: 20 },
  { name: "blue", min: 6, max: 8 },
  { name: "purple", min: 0, max: 6 },
];

// TV shows use a completely different popularity_score scale than movies —
// the floor across the entire tv_shows table is ~4, so the movie thresholds
// above would leave "purple" permanently empty. Recalibrated against real
// tv_player_games win-rate data this session: <8 -> 34% win rate, 8-13 ->
// 42%, 13-25 -> 54%, 25+ -> 61%.
//
// purple/blue boundary raised 8 -> 11 (2026-07-15): same pass as the movie
// tiers above. Kept short of a full proportional double (8 -> 16) because
// TV's blue pool is thinner than movies' — 16 would've left blue at ~3
// candidates. 11 more than doubles purple's supply (18 -> 42) while leaving
// blue at 13 candidates.
const TV_TIERS = [
  { name: "yellow", min: 25, max: Infinity },
  { name: "green", min: 13, max: 25 },
  { name: "blue", min: 11, max: 13 },
  { name: "purple", min: 0, max: 11 },
];

const CONTENT_CONFIGS = {
  movie: {
    tiers: MOVIE_TIERS,
    poolQuery: `
      SELECT p.movie_id AS id, m.title, m.popularity_score
      FROM puzzles p
      JOIN movies m ON m.id = p.movie_id
      WHERE p.puzzle_date < CURRENT_DATE
      ORDER BY random()
    `,
    castQuery: `
      SELECT movie_id AS content_id, tmdb_actor_id, actor_name, character_name, profile_url, order_index
      FROM movie_cast WHERE movie_id = ANY($1) ORDER BY order_index ASC
    `,
    usedIdsQuery: `SELECT movie_id AS id FROM connections_puzzle_movies WHERE movie_id IS NOT NULL`,
  },
  tv: {
    tiers: TV_TIERS,
    poolQuery: `
      SELECT p.show_id AS id, s.title, s.popularity_score
      FROM tv_puzzles p
      JOIN tv_shows s ON s.id = p.show_id
      WHERE p.puzzle_date < CURRENT_DATE
      ORDER BY random()
    `,
    castQuery: `
      SELECT show_id AS content_id, tmdb_actor_id, actor_name, character_name, profile_url, order_index
      FROM tv_show_cast WHERE show_id = ANY($1) ORDER BY order_index ASC
    `,
    usedIdsQuery: `SELECT tv_show_id AS id FROM connections_puzzle_movies WHERE tv_show_id IS NOT NULL`,
  },
};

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

// Build tier candidate pools for one content type: already-played
// movies/shows, not yet used in any Connections puzzle, bucketed by
// popularity_score, pre-shuffled.
async function fetchTierPools(gameType, usedIds) {
  const config = CONTENT_CONFIGS[gameType];
  const { rows } = await pool.query(config.poolQuery);
  const fresh = rows.filter((m) => !usedIds.has(m.id));

  const pools = {};
  for (const tier of config.tiers) {
    pools[tier.name] = fresh.filter(
      (m) => m.popularity_score >= tier.min && m.popularity_score < tier.max
    );
  }
  return pools;
}

// Pop one not-yet-tried movie/show per tier from the shuffled pools,
// skipping ones already attempted this day (tracked in `excludeIds`).
function pickCandidateQuadruple(tiers, pools, cursors, excludeIds) {
  const picked = {};
  for (const tier of tiers) {
    const p = pools[tier.name];
    let cursor = cursors[tier.name];
    while (cursor < p.length && excludeIds.has(p[cursor].id)) cursor++;
    if (cursor >= p.length) return null; // tier exhausted
    picked[tier.name] = p[cursor];
    cursors[tier.name] = cursor + 1;
  }
  return picked;
}

// Given 4 candidate movies/shows, fetch full cast, exclude actors that
// appear in more than one's full cast (not just the chosen 4 — a chosen
// actor who ALSO appears, unchosen, in another of the day's picks creates a
// "correct but marked wrong" trap), drop cross-tier display-name
// collisions, and take the top 4 by billing per movie/show if every tier
// still has >=4 eligible.
async function buildPuzzleFromQuadruple(gameType, quadruple) {
  const config = CONTENT_CONFIGS[gameType];
  const contentIds = config.tiers.map((t) => quadruple[t.name].id);
  const { rows: castRows } = await pool.query(config.castQuery, [contentIds]);

  const castByContent = {};
  for (const t of config.tiers) castByContent[quadruple[t.name].id] = [];
  for (const row of castRows) castByContent[row.content_id]?.push(row);

  // tmdb_actor_id -> set of content ids they appear in, across all 4 full casts
  const idToContent = new Map();
  for (const row of castRows) {
    if (!row.tmdb_actor_id) continue;
    if (!idToContent.has(row.tmdb_actor_id)) idToContent.set(row.tmdb_actor_id, new Set());
    idToContent.get(row.tmdb_actor_id).add(row.content_id);
  }
  const conflictedIds = new Set(
    [...idToContent.entries()].filter(([, contents]) => contents.size > 1).map(([id]) => id)
  );

  // cross-tier display-name collisions (different tmdb id, same shown name)
  const nameCounts = new Map();
  for (const row of castRows) {
    const key = row.actor_name.trim().toLowerCase();
    nameCounts.set(key, (nameCounts.get(key) || 0) + 1);
  }

  const eligibleByContent = {};
  for (const t of config.tiers) {
    const contentId = quadruple[t.name].id;
    eligibleByContent[t.name] = castByContent[contentId].filter(
      (a) =>
        a.tmdb_actor_id &&
        a.profile_url &&
        !conflictedIds.has(a.tmdb_actor_id) &&
        nameCounts.get(a.actor_name.trim().toLowerCase()) === 1
    );
    if (eligibleByContent[t.name].length < 4) return null; // this quadruple can't be salvaged
  }

  return config.tiers.map((t) => ({
    tier: t.name,
    content: quadruple[t.name],
    actors: eligibleByContent[t.name].slice(0, 4),
  }));
}

async function main() {
  const todayUtc = stripToUtcMidnight(new Date());

  const { rows: lastRows } = await pool.query(
    `SELECT puzzle_date, game_number, game_type FROM connections_puzzles ORDER BY puzzle_date DESC LIMIT 1`
  );

  let nextGameNumber;
  let nextDate;
  let nextGameType;
  if (lastRows.length === 0) {
    nextGameNumber = 1;
    nextDate = todayUtc;
    nextGameType = "movie";
  } else {
    const lastDate = stripToUtcMidnight(new Date(lastRows[0].puzzle_date));
    nextGameNumber = lastRows[0].game_number + 1;
    nextDate = addUtcDays(lastDate, 1);
    if (nextDate < todayUtc) nextDate = todayUtc;
    nextGameType = lastRows[0].game_type === "movie" ? "tv" : "movie";
  }

  const usedIdsByType = {};
  for (const type of ["movie", "tv"]) {
    const { rows } = await pool.query(CONTENT_CONFIGS[type].usedIdsQuery);
    usedIdsByType[type] = new Set(rows.map((r) => r.id));
  }

  const poolsByType = {
    movie: await fetchTierPools("movie", usedIdsByType.movie),
    tv: await fetchTierPools("tv", usedIdsByType.tv),
  };
  const cursorsByType = {
    movie: { yellow: 0, green: 0, blue: 0, purple: 0 },
    tv: { yellow: 0, green: 0, blue: 0, purple: 0 },
  };

  for (const type of ["movie", "tv"]) {
    for (const t of CONTENT_CONFIGS[type].tiers) {
      console.log(`[${type}] Tier ${t.name}: ${poolsByType[type][t.name].length} candidates available`);
    }
  }

  const horizonEnd = addUtcDays(todayUtc, HORIZON_DAYS);
  let created = 0;
  let skipped = 0;

  while (nextDate <= horizonEnd) {
    const dateStr = toDateStr(nextDate);

    const existing = await pool.query(`SELECT 1 FROM connections_puzzles WHERE puzzle_date = $1::date`, [dateStr]);
    if (existing.rows.length > 0) {
      console.log(`Skipping ${dateStr}, Connections puzzle already exists.`);
      nextDate = addUtcDays(nextDate, 1);
      continue;
    }

    const gameType = nextGameType;
    const config = CONTENT_CONFIGS[gameType];
    const pools = poolsByType[gameType];
    const cursors = cursorsByType[gameType];

    let groups = null;
    const excludeIds = new Set();
    for (let attempt = 0; attempt < MAX_ATTEMPTS_PER_DAY; attempt++) {
      const quadruple = pickCandidateQuadruple(config.tiers, pools, cursors, excludeIds);
      if (!quadruple) break; // a tier ran out of candidates entirely
      groups = await buildPuzzleFromQuadruple(gameType, quadruple);
      if (groups) break;
      for (const t of config.tiers) excludeIds.add(quadruple[t.name].id);
    }

    if (!groups) {
      console.log(
        `No valid ${gameType} Connections puzzle available for ${dateStr} (tier pool exhausted) — ` +
          `skipping this day, will retry on a future run once more ${gameType} supply exists.`
      );
      skipped++;
      // Keep the alternation pattern intact for the day after, and keep
      // trying — a gap here doesn't block the other content type at all.
      nextGameType = nextGameType === "movie" ? "tv" : "movie";
      nextDate = addUtcDays(nextDate, 1);
      continue;
    }

    console.log(
      `${DRY_RUN ? "[dry run] would create" : "Creating"} ${gameType} Connections #${nextGameNumber} for ${dateStr}: ` +
        groups.map((g) => `${g.tier}=${g.content.title}`).join(", ")
    );

    if (!DRY_RUN) {
      const { rows: puzzleRows } = await pool.query(
        `INSERT INTO connections_puzzles (game_number, puzzle_date, game_type) VALUES ($1, $2::date, $3) RETURNING id`,
        [nextGameNumber, dateStr, gameType]
      );
      const puzzleId = puzzleRows[0].id;

      for (const g of groups) {
        if (gameType === "movie") {
          await pool.query(
            `INSERT INTO connections_puzzle_movies (connections_puzzle_id, movie_id, tier) VALUES ($1, $2, $3)`,
            [puzzleId, g.content.id, g.tier]
          );
        } else {
          await pool.query(
            `INSERT INTO connections_puzzle_movies (connections_puzzle_id, tv_show_id, tier) VALUES ($1, $2, $3)`,
            [puzzleId, g.content.id, g.tier]
          );
        }
        for (const actor of g.actors) {
          if (gameType === "movie") {
            await pool.query(
              `INSERT INTO connections_puzzle_actors
               (connections_puzzle_id, tier, movie_id, tmdb_actor_id, actor_name, character_name, profile_url)
               VALUES ($1, $2, $3, $4, $5, $6, $7)`,
              [puzzleId, g.tier, g.content.id, actor.tmdb_actor_id, actor.actor_name, actor.character_name, actor.profile_url]
            );
          } else {
            await pool.query(
              `INSERT INTO connections_puzzle_actors
               (connections_puzzle_id, tier, tv_show_id, tmdb_actor_id, actor_name, character_name, profile_url)
               VALUES ($1, $2, $3, $4, $5, $6, $7)`,
              [puzzleId, g.tier, g.content.id, actor.tmdb_actor_id, actor.actor_name, actor.character_name, actor.profile_url]
            );
          }
        }
      }
    }

    created++;
    nextGameNumber++;
    nextGameType = nextGameType === "movie" ? "tv" : "movie";
    nextDate = addUtcDays(nextDate, 1);
  }

  console.log(`Done. ${DRY_RUN ? "Would create" : "Created"} ${created} Connections puzzles, skipped ${skipped} days.`);
  await pool.end();
}

main().catch((err) => {
  console.error("Error seeding Connections puzzles:", err);
  process.exit(1);
});
