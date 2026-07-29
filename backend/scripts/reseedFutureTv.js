// reseedFutureTv.js
require("dotenv").config();
const { Pool } = require("pg");
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

const HORIZON_DAYS = parseInt(process.env.TV_PUZZLE_HORIZON_DAYS || "60", 10);
const DRY_RUN = process.env.DRY_RUN === "1";

const CORE_FLOOR   = 550;  // vote_count
const SPICE_FLOOR  = 300;
const SPICE_RATIO  = 0.15;  // was 0.20 — TV is the worst-performing game (~41% win), cutting the low-recognizability slice is the highest-leverage single fix
const EPISODE_CORE = 200;   // long-runner rescue -> core even at softer votes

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

    const del = await client.query(`DELETE FROM tv_puzzles WHERE puzzle_date > $1::date`, [todayStr]);
    console.log(`Deleted ${del.rowCount} future TV puzzles (after ${todayStr})`);

    const { rows: maxRows } = await client.query(`SELECT COALESCE(MAX(game_number),0) AS n FROM tv_puzzles`);
    const { rows: lastRows } = await client.query(`SELECT puzzle_date FROM tv_puzzles ORDER BY puzzle_date DESC LIMIT 1`);
    let nextGameNumber = Number(maxRows[0].n) + 1;
    let nextDate = lastRows.length ? addDays(stripUtc(new Date(lastRows[0].puzzle_date)), 1) : todayUtc;
    if (nextDate < addDays(todayUtc, 1)) nextDate = addDays(todayUtc, 1);

    const horizonEnd = addDays(todayUtc, HORIZON_DAYS);

    const { rows: usedRows } = await client.query(`SELECT show_id FROM tv_puzzles`);
    const used = new Set(usedRows.map((r) => r.show_id));

    const { rows: cand } = await client.query(
      `
      select s.id, s.title, s.vote_count,
             coalesce(sum(c.total_episode_count), 0) as cast_episode_sum
      from tv_shows s
      join tv_show_cast c on c.show_id = s.id
      where s.vote_count >= $1
      group by s.id
      having count(c.id) >= 6
      order by random()
      `,
      [SPICE_FLOOR]
    );

    const fresh = cand.filter((r) => !used.has(r.id));
    const isCore = (r) => r.vote_count >= CORE_FLOOR || Number(r.cast_episode_sum) >= EPISODE_CORE;
    const core  = shuffle(fresh.filter(isCore));
    const spice = shuffle(fresh.filter((r) => !isCore(r)));
    console.log(`Pool: ${core.length} core + ${spice.length} spice`);

    const coreNeeded = Math.ceil(HORIZON_DAYS * (1 - SPICE_RATIO));
    if (core.length < coreNeeded) {
      console.warn(`\n⚠️  Only ${core.length} core shows for ~${coreNeeded} core slots. Lower CORE_FLOOR or shorten horizon.\n`);
    }

    const ordered = [];
    let ci = 0, si = 0;
    while (ci < core.length || si < spice.length) {
      if (Math.random() < SPICE_RATIO && si < spice.length) ordered.push(spice[si++]);
      else if (ci < core.length) ordered.push(core[ci++]);
      else if (si < spice.length) ordered.push(spice[si++]);
    }

    let created = 0, idx = 0;
    while (idx < ordered.length && nextDate <= horizonEnd) {
      const show = ordered[idx++];
      await client.query(
        `insert into tv_puzzles (puzzle_date, game_number, show_id) values ($1::date, $2, $3)`,
        [toStr(nextDate), nextGameNumber, show.id]
      );
      console.log(`#${nextGameNumber}  ${toStr(nextDate)}  ${show.title} (vc=${show.vote_count})`);
      created++; nextGameNumber++; nextDate = addDays(nextDate, 1);
    }

    if (DRY_RUN) {
      await client.query("ROLLBACK");
      console.log(`\n[DRY RUN] Would reseed ${created} TV puzzles. Nothing committed.`);
    } else {
      await client.query("COMMIT");
      console.log(`\nDone. Reseeded ${created} TV puzzles through ${toStr(horizonEnd)}.`);
    }
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("TV reseed failed, rolled back:", err);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}
main();