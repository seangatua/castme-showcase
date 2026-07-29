require("dotenv").config();
const fetch = require("node-fetch");
const { Pool } = require("pg");
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const TMDB_API_KEY = process.env.TMDB_API_KEY;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const { rows } = await pool.query(
    `SELECT id, tmdb_id FROM tv_shows WHERE creator IS NULL OR genres IS NULL ORDER BY id`
  );
  console.log(`Backfilling ${rows.length} TV shows...`);
  let done = 0;
  for (const s of rows) {
    try {
      await sleep(250);
      const res = await fetch(`https://api.themoviedb.org/3/tv/${s.tmdb_id}?api_key=${TMDB_API_KEY}`);
      if (!res.ok) { console.warn(`skip ${s.tmdb_id}: ${res.status}`); continue; }
      const d = await res.json();
      const creator = (d.created_by || []).map((c) => c.name).join(", ") || null;
      const genres = (d.genres || []).map((g) => g.name).join(", ") || null;
      await pool.query(`UPDATE tv_shows SET creator = $2, genres = $3 WHERE id = $1`, [s.id, creator, genres]);
      if (++done % 50 === 0) console.log(`...${done}/${rows.length}`);
    } catch (e) { console.warn(`err ${s.tmdb_id}: ${e.message}`); }
  }
  console.log(`Done. Updated ${done}.`);
  await pool.end();
}
main().catch((e) => { console.error(e); process.exit(1); });