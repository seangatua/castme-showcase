// backfillScoresTv.js
require("dotenv").config();
const fetch = require("node-fetch");
const { Pool } = require("pg");

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const TMDB_API_KEY = process.env.TMDB_API_KEY;
const DELAY_MS = 250;
const TOP_CAST_N = 6;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchShow(tmdbId) {
  const res = await fetch(
    `https://api.themoviedb.org/3/tv/${tmdbId}?api_key=${TMDB_API_KEY}&append_to_response=aggregate_credits`
  );
  if (!res.ok) throw new Error(`TMDB tv ${tmdbId}: ${res.status}`);
  return res.json();
}

function topCastPopularity(details) {
  const cast = details?.aggregate_credits?.cast || [];
  const acting = cast
    .filter((c) => c.known_for_department === "Acting")
    .sort((a, b) => (a.order ?? 999) - (b.order ?? 999))
    .slice(0, TOP_CAST_N);
  if (!acting.length) return null;
  const avg = acting.reduce((s, c) => s + (c.popularity ?? 0), 0) / acting.length;
  return Number(avg.toFixed(3));
}

async function main() {
  const { rows } = await pool.query(
    `SELECT id, tmdb_id, title FROM tv_shows WHERE vote_count IS NULL ORDER BY id`
  );
  console.log(`Backfilling ${rows.length} TV shows...`);

  let done = 0, failed = 0;
  for (const s of rows) {
    try {
      await sleep(DELAY_MS);
      const d = await fetchShow(s.tmdb_id);
      await pool.query(
        `UPDATE tv_shows SET vote_count = $2, vote_average = $3, top_cast_pop = $4 WHERE id = $1`,
        [s.id, d.vote_count ?? 0, d.vote_average ?? null, topCastPopularity(d)]
      );
      done++;
      if (done % 100 === 0) console.log(`...${done}/${rows.length}`);
    } catch (err) {
      failed++;
      console.warn(`skip ${s.title}: ${err.message}`);
    }
  }
  console.log(`Done. Updated ${done}, failed ${failed}`);
  await pool.end();
}

main().catch((e) => { console.error(e); process.exit(1); });