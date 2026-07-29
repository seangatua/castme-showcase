// seedSixDegreesPuzzles.js
//
// Generates daily Six Degrees puzzles: picks a start/end actor pair (both
// lead-billed in a widely-recognized movie -- the "endpoints must be
// notable" rule), runs the bidirectional BFS resolver once to find the
// true shortest path, and only accepts the pair if that path is 3-5
// degrees (rejects 1-2 as boring/direct co-stars, rejects "not found
// within 5" as too obscure/risky -- leaves headroom under the hard
// 6-degree player ceiling for hints and off-canonical-but-valid routes).
// This BFS check at generation time is also the "guarantee at least one
// reasonably-short obvious path exists" requirement -- it IS that check.
//
// Each accepted pair's canonical_path/shortest_degrees is computed ONCE
// here and stored -- mirrors the original bot_path precompute model, not
// a per-player live computation, since the pair is fixed for the whole day.
//
// The actual pair-picking/BFS/grading logic lives in
// lib/sixDegreesPuzzleGenerator.js, shared with routes/admin.js's
// on-demand /api/admin/six-degrees/generate ("reroll this puzzle" button)
// -- this script is just the day-by-day driver loop around it.
//
// Usage:
//   node scripts/seedSixDegreesPuzzles.js            # generate
//   node scripts/seedSixDegreesPuzzles.js --dry-run   # log only, no writes
//
// Each candidate pair attempt runs a real bidirectional BFS (real TMDB
// calls, ~30-60s+ per attempt on a cold cache) -- this script is expected
// to take minutes, not seconds. That's fine: it's a generation-time batch
// job, never on a live request path.
require("dotenv").config();
const { Pool } = require("pg");
const {
  fetchNotableActorPool,
  fetchRecentlyUsedActorIds,
  fetchUsedPairKeys,
  findValidPuzzle,
  insertPuzzle,
  ENDPOINT_COOLDOWN_DAYS,
} = require("../lib/sixDegreesPuzzleGenerator");

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

const DRY_RUN = process.argv.includes("--dry-run");
const HORIZON_DAYS = parseInt(process.env.SIX_DEGREES_HORIZON_DAYS || "7", 10);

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

function logAttempt(dateStr) {
  return (evt) => {
    if (evt.type === "pool-exhausted") {
      console.log(`  [${dateStr}] candidate pool exhausted after ${evt.attempt} attempt(s)`);
    } else if (evt.type === "trying") {
      console.log(`  [${dateStr}] attempt ${evt.attempt + 1}: ${evt.a.name} <-> ${evt.b.name}...`);
    } else if (evt.type === "resolved") {
      console.log(`    resolved:`, evt.result ? `${evt.result.degrees} degrees` : "no path found");
    } else if (evt.type === "too-easy") {
      console.log(`    too easy (${evt.degrees} degrees) — rejecting`);
    } else if (evt.type === "checking-solvable") {
      console.log(`    checking for a mainstream (human-findable) path...`);
    } else if (evt.type === "solvable-check-resolved" && evt.obvious) {
      console.log(`    obvious path found: ${evt.obvious.degrees} degrees`);
    } else if (evt.type === "no-obvious-path") {
      console.log(`    no mainstream path within 6 degrees — rejecting (not realistically solvable)`);
    }
  };
}

async function main() {
  const todayUtc = stripToUtcMidnight(new Date());

  const { rows: lastRows } = await pool.query(
    `SELECT puzzle_date, game_number FROM six_degrees_puzzles ORDER BY puzzle_date DESC LIMIT 1`
  );

  let nextGameNumber;
  let nextDate;
  if (lastRows.length === 0) {
    nextGameNumber = 1;
    nextDate = todayUtc;
  } else {
    const lastDate = stripToUtcMidnight(new Date(lastRows[0].puzzle_date));
    nextGameNumber = lastRows[0].game_number + 1;
    nextDate = addUtcDays(lastDate, 1);
    if (nextDate < todayUtc) nextDate = todayUtc;
  }

  const actorPool = await fetchNotableActorPool(pool);
  console.log(`Notable endpoint candidate pool: ${actorPool.length} actors`);
  const usedPairKeys = await fetchUsedPairKeys(pool);
  const recentlyUsedIds = await fetchRecentlyUsedActorIds(pool, ENDPOINT_COOLDOWN_DAYS);

  const horizonEnd = addUtcDays(todayUtc, HORIZON_DAYS);
  let created = 0;
  let skipped = 0;

  while (nextDate <= horizonEnd) {
    const dateStr = toDateStr(nextDate);

    const existing = await pool.query(`SELECT 1 FROM six_degrees_puzzles WHERE puzzle_date = $1::date`, [dateStr]);
    if (existing.rows.length > 0) {
      console.log(`Skipping ${dateStr}, Six Degrees puzzle already exists.`);
      nextDate = addUtcDays(nextDate, 1);
      continue;
    }

    const accepted = await findValidPuzzle(pool, {
      actorPool,
      usedPairKeys,
      recentlyUsedIds,
      onAttempt: logAttempt(dateStr),
    });

    if (!accepted) {
      console.log(`No solvable Six Degrees pair found for ${dateStr} — skipping this day.`);
      skipped++;
      nextDate = addUtcDays(nextDate, 1);
      continue;
    }

    console.log(
      `${DRY_RUN ? "[dry run] would create" : "Creating"} Six Degrees #${nextGameNumber} for ${dateStr}: ` +
        `${accepted.a.name} -> ${accepted.b.name} (${accepted.degrees} degrees, obvious path: ${accepted.obvious.degrees} degrees)`
    );

    if (!DRY_RUN) {
      await insertPuzzle(pool, {
        gameNumber: nextGameNumber,
        dateStr,
        accepted,
        obvious: accepted.obvious,
        obviousMeanPopularity: accepted.obviousMeanPopularity,
        canonicalMeanPopularity: accepted.canonicalMeanPopularity,
      });
      usedPairKeys.add(accepted.pairKey);
      recentlyUsedIds.add(accepted.a.id);
      recentlyUsedIds.add(accepted.b.id);
    }

    created++;
    nextGameNumber++;
    nextDate = addUtcDays(nextDate, 1);
  }

  console.log(`\nDone. Created ${created}, skipped ${skipped}.`);
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
