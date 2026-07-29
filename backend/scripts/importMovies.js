require("dotenv").config();
const fetch = require("node-fetch");  
const { Pool } = require("pg");

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

const TMDB_API_KEY = process.env.TMDB_API_KEY;

// Start small: a few TMDB IDs you like
const SEED_TMDB_IDS = [
  1368337,
  


  



];

async function fetchMovieDetails(tmdbId) {
  const url = `https://api.themoviedb.org/3/movie/${tmdbId}?api_key=${TMDB_API_KEY}&append_to_response=credits`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`TMDB error for ${tmdbId}: ${res.status}`);
  }
  return res.json();
}

// basic scoring: popularity vs billing order
function scoreCastMember(c) {
  const popularity = c.popularity ?? 0;
  const order = c.order ?? 999;
  return popularity - order * 0.5;
}

async function importOne(tmdbId) {
  const details = await fetchMovieDetails(tmdbId);

  const imdbId = details.imdb_id;
  const title = details.title;
  const year = details.release_date ? Number(details.release_date.slice(0, 4)) : null;
  const posterUrl = details.poster_path
    ? `https://image.tmdb.org/t/p/w500${details.poster_path}`
    : null;

    const popularityScore = details.popularity ?? null;
    const voteCount = details.vote_count ?? 0;
    const voteAverage = details.vote_average ?? null;

    const fullCast = (details.credits && details.credits.cast) || [];
    const actingCast = fullCast.filter(c => c.known_for_department === "Acting");

    const topBilled = [...actingCast]
      .sort((a, b) => (a.order ?? 999) - (b.order ?? 999))
      .slice(0, 5);
    const topCastPop = topBilled.length
      ? Number((topBilled.reduce((s, c) => s + (c.popularity ?? 0), 0) / topBilled.length).toFixed(3))
      : null;

    const movieRes = await pool.query(
      `
        INSERT INTO movies (tmdb_id, imdb_id, title, year, poster_url, popularity_score, vote_count, vote_average, top_cast_pop)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        ON CONFLICT (tmdb_id) DO UPDATE SET
          imdb_id = EXCLUDED.imdb_id,
          title = EXCLUDED.title,
          year = EXCLUDED.year,
          poster_url = EXCLUDED.poster_url,
          popularity_score = EXCLUDED.popularity_score,
          vote_count = EXCLUDED.vote_count,
          vote_average = EXCLUDED.vote_average,
          top_cast_pop = EXCLUDED.top_cast_pop
        RETURNING id
      `,
      [tmdbId, imdbId, title, year, posterUrl, popularityScore, voteCount, voteAverage, topCastPop]
    );
    const movieId = movieRes.rows[0].id;


  

  const sorted = actingCast
    .map(c => ({ ...c, _score: scoreCastMember(c) }))
    .sort((a, b) => b._score - a._score);

  const selected = sorted.slice(0, 6);

  await pool.query(`DELETE FROM movie_cast WHERE movie_id = $1`, [movieId]);

  for (let i = 0; i < selected.length; i++) {
    const c = selected[i];
    const profileUrl = c.profile_path
      ? `https://image.tmdb.org/t/p/w300${c.profile_path}`
      : null;

    await pool.query(
      `
        INSERT INTO movie_cast (movie_id, actor_name, character_name, order_index, tmdb_actor_id, profile_url)
        VALUES ($1, $2, $3, $4, $5, $6)
      `,
      [movieId, c.name, c.character, i + 1, c.id, profileUrl]
    );
  }

  console.log(`Imported: ${title} (${year})`);
}

async function main() {
  for (const id of SEED_TMDB_IDS) {
    try {
      await importOne(id);
    } catch (err) {
      console.warn(`Skipping ${id}: ${err.message}`);
    }
  }
  await pool.end();
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
