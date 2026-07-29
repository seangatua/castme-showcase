#!/usr/bin/env node
// One-off backfill for actor_recognitions, covering history from before the
// live logging in /api/guess existed.
//
// Approximation, not exact reconstruction: we don't know which movie/show a
// player actually guessed on each historical attempt, only how many attempts
// a WIN took. Since actors reveal in reverse order_index (least-billed
// first), a win in N attempts means the player had definitely seen the
// bottom N actors (by order_index) by the time they solved it — so those N
// actors get credited as "recognized" for that win. Losses contribute
// nothing (never confirmed who, if anyone, they recognized).
//
// Idempotent: skips any (anon_id, game_number, game_type) that already has
// at least one recognition row (from live play or a prior run of this
// script), so it's safe to re-run.
//
// Usage:
//   node scripts/backfillActorRecognitions.js --dry-run   # counts only, no writes
//   node scripts/backfillActorRecognitions.js             # actually inserts

require("dotenv").config();

const DRY_RUN = process.argv.includes("--dry-run");
const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const headers = { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" };

async function sb(path, params) {
  const qs = new URLSearchParams(params).toString();
  const res = await fetch(`${url}/rest/v1/${path}?${qs}`, { headers });
  if (!res.ok) throw new Error(`${path} failed: ${res.status} ${await res.text()}`);
  return res.json();
}

async function sbPaginated(path, params) {
  let all = [];
  let offset = 0;
  const limit = 1000;
  while (true) {
    const page = await sb(path, { ...params, limit: String(limit), offset: String(offset) });
    all = all.concat(page);
    if (page.length < limit) break;
    offset += limit;
  }
  return all;
}

async function backfillGameType({ gamesTable, puzzlesTable, castTable, fkCol, gameType }) {
  console.log(`\n=== ${gameType} ===`);

  const existing = await sbPaginated("actor_recognitions", {
    select: "anon_id,game_number",
    game_type: `eq.${gameType}`,
  });
  const covered = new Set(existing.map((r) => `${r.anon_id}|${r.game_number}`));
  console.log(`${covered.size} anon_id+game_number pairs already have recognition data`);

  const wins = await sbPaginated(gamesTable, {
    select: "anon_id,game_number,attempts,result",
    result: "eq.win",
  });
  console.log(`${wins.length} total wins found`);

  const toBackfill = wins.filter(
    (w) => typeof w.attempts === "number" && w.attempts > 0 && !covered.has(`${w.anon_id}|${w.game_number}`)
  );
  console.log(`${toBackfill.length} wins need backfilling`);

  const byGame = new Map();
  for (const w of toBackfill) {
    if (!byGame.has(w.game_number)) byGame.set(w.game_number, []);
    byGame.get(w.game_number).push(w);
  }
  console.log(`spanning ${byGame.size} distinct puzzles`);

  let totalInserted = 0;
  let skippedNoPuzzle = 0;
  for (const [gameNumber, rows] of byGame) {
    const puzzle = await sb(puzzlesTable, {
      select: `game_number,${fkCol}`,
      game_number: `eq.${gameNumber}`,
      limit: "1",
    });
    const fk = puzzle[0]?.[fkCol];
    if (!fk) { skippedNoPuzzle++; continue; }

    // reveal order = least-billed first = order_index DESCENDING
    const cast = await sb(castTable, {
      select: "actor_name,tmdb_actor_id,order_index",
      [fkCol]: `eq.${fk}`,
      order: "order_index.desc",
    });
    if (!cast.length) continue;

    const inserts = [];
    for (const w of rows) {
      const revealed = cast.slice(0, Math.min(w.attempts, cast.length));
      for (const actor of revealed) {
        inserts.push({
          anon_id: w.anon_id,
          game_type: gameType,
          game_number: gameNumber,
          actor_tmdb_id: actor.tmdb_actor_id,
          actor_name: actor.actor_name,
        });
      }
    }

    if (DRY_RUN) {
      totalInserted += inserts.length;
      continue;
    }

    for (let i = 0; i < inserts.length; i += 500) {
      const chunk = inserts.slice(i, i + 500);
      const res = await fetch(`${url}/rest/v1/actor_recognitions`, {
        method: "POST", headers, body: JSON.stringify(chunk),
      });
      if (!res.ok) {
        console.error(`insert failed for game ${gameNumber}:`, await res.text());
      } else {
        totalInserted += chunk.length;
      }
    }
  }

  if (skippedNoPuzzle) console.log(`skipped ${skippedNoPuzzle} game numbers with no matching puzzle row`);
  console.log(`${DRY_RUN ? "[dry run] would insert" : "inserted"} ${totalInserted} recognition rows`);
}

async function main() {
  console.log(DRY_RUN ? "DRY RUN — no writes will happen" : "LIVE RUN — writing to actor_recognitions");
  await backfillGameType({
    gamesTable: "player_games", puzzlesTable: "puzzles", castTable: "movie_cast",
    fkCol: "movie_id", gameType: "movie",
  });
  await backfillGameType({
    gamesTable: "tv_player_games", puzzlesTable: "tv_puzzles", castTable: "tv_show_cast",
    fkCol: "show_id", gameType: "tv",
  });
}

main().catch((e) => { console.error("FATAL", e); process.exit(1); });
