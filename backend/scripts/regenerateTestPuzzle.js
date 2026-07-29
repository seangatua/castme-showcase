// regenerateTestPuzzle.js — one-off: re-rolls a puzzle's actor pair for
// local testing variety. Delegates the pool/acceptance logic entirely to
// lib/sixDegreesPuzzleGenerator.js (the same module seedSixDegreesPuzzles.js
// and the admin reroll button use) instead of keeping its own copy -- this
// script used to duplicate that logic and had quietly drifted out of sync
// with real notability/acceptance fixes made there.
require("dotenv").config();
const { Pool } = require("pg");
const {
  fetchNotableActorPool,
  fetchUsedPairKeys,
  findValidPuzzle,
  updatePuzzle,
} = require("../lib/sixDegreesPuzzleGenerator");

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

const TARGET_GAME_NUMBER = parseInt(process.argv[2] || "1", 10);
// Optional 2nd CLI arg: raises the vote_count floor for this run only
// (e.g. `node scripts/regenerateTestPuzzle.js 5 80`), biasing the
// candidate pool toward even-more-famous leads than the standard gate.
// Restored via fetchNotableActorPool's voteFloorOverride param.
const VOTE_FLOOR_OVERRIDE = process.argv[3] ? parseFloat(process.argv[3]) : undefined;
// This script always got a higher retry budget than the daily batch job's
// default (6) -- a one-off manual reroll is worth waiting longer for.
const MAX_ATTEMPTS = 8;

function logAttempt(evt) {
  if (evt.type === "pool-exhausted") {
    console.log(`  candidate pool exhausted after ${evt.attempt} attempt(s)`);
  } else if (evt.type === "trying") {
    console.log(`  attempt ${evt.attempt + 1}: ${evt.a.name} <-> ${evt.b.name}...`);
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
}

async function main() {
  const { rows: existingRows } = await pool.query(
    `SELECT pair_key, puzzle_date FROM six_degrees_puzzles WHERE game_number = $1`,
    [TARGET_GAME_NUMBER]
  );
  if (existingRows.length === 0) {
    console.error(`No puzzle found for game_number=${TARGET_GAME_NUMBER}`);
    process.exit(1);
  }

  const { rows: usedPairRows } = await pool.query(
    `SELECT pair_key FROM six_degrees_puzzles WHERE game_number != $1`,
    [TARGET_GAME_NUMBER]
  );
  // Exclude only OTHER puzzles' pairs -- this puzzle's own current pair is
  // fair game to reroll away from, same reasoning as generatePuzzleForDate's
  // replace path (a reroll excludes the two actors via no recentlyUsedIds
  // here, so it can legitimately reuse them elsewhere later).
  const usedPairKeys = new Set(usedPairRows.map((r) => r.pair_key));

  const actorPool = await fetchNotableActorPool(pool, { voteFloorOverride: VOTE_FLOOR_OVERRIDE });
  console.log(
    `Notable endpoint candidate pool: ${actorPool.length} actors` +
      (VOTE_FLOOR_OVERRIDE ? ` (vote_count >= ${VOTE_FLOOR_OVERRIDE})` : "")
  );

  const accepted = await findValidPuzzle(pool, {
    actorPool,
    usedPairKeys,
    recentlyUsedIds: new Set(),
    onAttempt: logAttempt,
    maxAttempts: MAX_ATTEMPTS,
  });

  if (!accepted) {
    console.error(`No valid pair found.`);
    await pool.end();
    process.exit(1);
  }

  console.log(
    `Updating Six Degrees #${TARGET_GAME_NUMBER}: ${accepted.a.name} -> ${accepted.b.name} ` +
      `(${accepted.degrees} degrees, obvious path: ${accepted.obvious.degrees} degrees)`
  );

  await updatePuzzle(pool, {
    gameNumber: TARGET_GAME_NUMBER,
    accepted,
    obvious: accepted.obvious,
    obviousMeanPopularity: accepted.obviousMeanPopularity,
    canonicalMeanPopularity: accepted.canonicalMeanPopularity,
  });

  console.log("Done.");
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
