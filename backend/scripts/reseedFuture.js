// reseedFuture.js — one-time cleanup of the upcoming queue
require("dotenv").config();
const { Pool } = require("pg");
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

const HORIZON_DAYS = parseInt(process.env.PUZZLE_HORIZON_DAYS || "60", 10);
const DRY_RUN = process.env.DRY_RUN === "1";
const RESEED_FROM_DATE = process.env.RESEED_FROM_DATE || null; // optional override: wipe/reseed strictly after this date instead of today, so already-good near-term days can be preserved

// recognizability tiers (vote_count based)
const CORE_FLOOR  = 14000;  // vote_count — solid "heard of it" (was 5000; raised to hit ~70% blended win rate — core tier at this floor averages ~72% in real data, n=9)
const SPICE_FLOOR = 1500;   // rarer-but-known; nothing below this enters rotation (was 500)
const SPICE_RATIO = 0.05;   // ~1 in 10 days is a spice pick (was 0.20 — core pool avg 65.6% win vs spice's 40.7%, nudging down to lift the blended average)
const CAST_RESCUE = 18;     // famous-cast promotion; raised to cut volatile single-actor noise (was 12)

const stripUtc = (d) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
const addDays  = (d, n) => { const x = new Date(d.getTime()); x.setUTCDate(x.getUTCDate() + n); return x; };
const toStr    = (d) => d.toISOString().slice(0, 10);
const shuffle  = (arr) => { const a = [...arr]; for (let i = a.length-1; i>0; i--){ const j = Math.floor(Math.random()*(i+1)); [a[i],a[j]]=[a[j],a[i]]; } return a; };

async function main() {
  const todayUtc = stripUtc(new Date());
  const todayStr = toStr(todayUtc);
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    // 1) wipe strictly-future puzzles only (today + past untouched), or from RESEED_FROM_DATE if set
    const deleteCutoff = RESEED_FROM_DATE || todayStr;
    const del = await client.query(`DELETE FROM puzzles WHERE puzzle_date > $1::date`, [deleteCutoff]);
    console.log(`Deleted ${del.rowCount} future puzzles (after ${deleteCutoff})`);

    // 2) resume game numbers + dates after the latest remaining puzzle
    const { rows: maxRows } = await client.query(`SELECT COALESCE(MAX(game_number),0) AS n FROM puzzles`);
    const { rows: lastRows } = await client.query(`SELECT puzzle_date FROM puzzles ORDER BY puzzle_date DESC LIMIT 1`);
    let nextGameNumber = Number(maxRows[0].n) + 1;
    let nextDate = lastRows.length ? addDays(stripUtc(new Date(lastRows[0].puzzle_date)), 1) : todayUtc;
    if (nextDate < addDays(todayUtc, 1)) nextDate = addDays(todayUtc, 1); // never seed today/past

    const horizonEnd = addDays(todayUtc, HORIZON_DAYS);

    // 3) movies already used anywhere
    const { rows: usedRows } = await client.query(`SELECT movie_id FROM puzzles`);
    const used = new Set(usedRows.map((r) => r.movie_id));

    // 4) tiered candidate pool
    const { rows: cand } = await client.query(
      `SELECT id, title, vote_count, top_cast_pop FROM movies WHERE vote_count >= $1 ORDER BY random()`,
      [SPICE_FLOOR]
    );
    const fresh = cand.filter((m) => !used.has(m.id));
    const isCore = (m) => m.vote_count >= CORE_FLOOR || (m.top_cast_pop ?? 0) >= CAST_RESCUE;
    const core  = shuffle(fresh.filter(isCore));
    const spice = shuffle(fresh.filter((m) => !isCore(m)));
    console.log(`Pool: ${core.length} core + ${spice.length} spice`);

    const ordered = [];
    let ci = 0, si = 0;
    while (ci < core.length || si < spice.length) {
      if (Math.random() < SPICE_RATIO && si < spice.length) ordered.push(spice[si++]);
      else if (ci < core.length) ordered.push(core[ci++]);
      else if (si < spice.length) ordered.push(spice[si++]);
    }

    // 5) seed to horizon
    let created = 0, idx = 0;
    while (idx < ordered.length && nextDate <= horizonEnd) {
      const m = ordered[idx++];
      await client.query(
        `INSERT INTO puzzles (puzzle_date, game_number, movie_id) VALUES ($1::date, $2, $3)`,
        [toStr(nextDate), nextGameNumber, m.id]
      );
      console.log(`#${nextGameNumber}  ${toStr(nextDate)}  ${m.title} (vc=${m.vote_count})`);
      created++; nextGameNumber++; nextDate = addDays(nextDate, 1);
    }

    if (DRY_RUN) {
      await client.query("ROLLBACK");
      console.log(`\n[DRY RUN] Would reseed ${created} puzzles. Nothing committed.`);
    } else {
      await client.query("COMMIT");
      console.log(`\nDone. Reseeded ${created} puzzles through ${toStr(horizonEnd)}.`);
    }
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("Reseed failed, rolled back:", err);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}
main();