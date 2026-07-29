require("dotenv").config();
const fetch = require("node-fetch");
const { Pool } = require("pg");

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const TMDB_API_KEY = process.env.TMDB_API_KEY;

const CURRENT_YEAR = new Date().getFullYear();
const START_YEAR = 1985;
const MIN_VOTE_COUNT = 12000; // 10k+ votes
const MIN_POPULARITY = 1;     // minimal popularity filter
// Movies releasing this year (incl. ones not out yet) haven't accumulated
// votes, so the vote-count floor would wrongly exclude them. Use a much
// lower bar for the current year and lean on popularity instead.
const CURRENT_YEAR_MIN_VOTE_COUNT = 0;
const CURRENT_YEAR_MIN_POPULARITY = 3;
const PAGES_PER_YEAR = 40;     // scan more pages since 10k+ is a stricter filter
const CURRENT_YEAR_PAGES = 30; // scan deeper for the current year since relaxed filters surface more results
const DELAY_MS = 250;          // be nice to TMDB rate limits

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function scoreCastMember(c) {
  const popularity = c.popularity ?? 0;
  const order = c.order ?? 999;
  return popularity - order * 0.5;
}

async function fetchDiscoverPage(year, page) {
  const isCurrentYear = year === CURRENT_YEAR;
  const minVoteCount = isCurrentYear ? CURRENT_YEAR_MIN_VOTE_COUNT : MIN_VOTE_COUNT;
  const minPopularity = isCurrentYear ? CURRENT_YEAR_MIN_POPULARITY : MIN_POPULARITY;

  const params = new URLSearchParams({
    api_key: TMDB_API_KEY,
    language: "en-US",
    sort_by: "popularity.desc",
    include_adult: "false",
    include_video: "false",
    "primary_release_date.gte": `${year}-01-01`,
    "primary_release_date.lte": `${year}-12-31`,
    "vote_count.gte": String(minVoteCount),
    "popularity.gte": String(minPopularity),
    //with_original_language: "en",
    page: String(page),
  });

  const res = await fetch(
    `https://api.themoviedb.org/3/discover/movie?${params}`
  );
  if (!res.ok) throw new Error(`Discover failed: ${res.status}`);
  const data = await res.json();
  return data.results || [];
}

async function fetchMovieDetails(tmdbId) {
  const res = await fetch(
    `https://api.themoviedb.org/3/movie/${tmdbId}?api_key=${TMDB_API_KEY}&append_to_response=credits`
  );
  if (!res.ok) throw new Error(`TMDB error for ${tmdbId}: ${res.status}`);
  return res.json();
}

async function movieExists(tmdbId) {
  const res = await pool.query(
    `SELECT id FROM movies WHERE tmdb_id = $1`,
    [tmdbId]
  );
  return res.rows.length > 0;
}

async function importOne(tmdbId) {
  await sleep(DELAY_MS);
  const details = await fetchMovieDetails(tmdbId);

  const title = details.title;
  const year = details.release_date
    ? Number(details.release_date.slice(0, 4))
    : null;
  const posterUrl = details.poster_path
    ? `https://image.tmdb.org/t/p/w500${details.poster_path}`
    : null;

  const popularityScore = details.popularity || null;

  const fullCast = (details.credits && details.credits.cast) || [];
  const actingCast = fullCast.filter(
    (c) => c.known_for_department === "Acting"
  );
  const director = (details.credits?.crew || [])
    .filter((c) => c.job === "Director").map((c) => c.name).join(", ") || null;
  const genres = (details.genres || []).map((g) => g.name).join(", ") || null;

  // Need at least 6 recognizable cast members
  if (actingCast.length < 6) {
    console.log(`Skipping ${title} — not enough cast (${actingCast.length})`);
    return null;
  }

  const sorted = actingCast
    .map((c) => ({ ...c, _score: scoreCastMember(c) }))
    .sort((a, b) => b._score - a._score);

  const selected = sorted.slice(0, 6);

  // Skip if top cast members have no profile photos
  const withPhotos = selected.filter((c) => c.profile_path);
  if (withPhotos.length < 4) {
    console.log(`Skipping ${title} — not enough cast photos`);
    return null;
  }

  const voteCount = details.vote_count ?? 0;
  const voteAverage = details.vote_average ?? null;

  const topBilled = [...actingCast]
    .sort((a, b) => (a.order ?? 999) - (b.order ?? 999))
    .slice(0, 5);
  const topCastPop = topBilled.length
    ? Number((topBilled.reduce((s, c) => s + (c.popularity ?? 0), 0) / topBilled.length).toFixed(3))
    : null;

  const movieRes = await pool.query(
    `INSERT INTO movies (tmdb_id, imdb_id, title, year, poster_url, popularity_score, vote_count, vote_average, top_cast_pop, genres, director)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
      ON CONFLICT (tmdb_id) DO UPDATE SET
        imdb_id = EXCLUDED.imdb_id, title = EXCLUDED.title, year = EXCLUDED.year,
        poster_url = EXCLUDED.poster_url, popularity_score = EXCLUDED.popularity_score,
        vote_count = EXCLUDED.vote_count, vote_average = EXCLUDED.vote_average,
        top_cast_pop = EXCLUDED.top_cast_pop, genres = EXCLUDED.genres, director = EXCLUDED.director
      RETURNING id`,
    [tmdbId, details.imdb_id, title, year, posterUrl, popularityScore, voteCount, voteAverage, topCastPop, genres, director]
  );
  const movieId = movieRes.rows[0].id;

  await pool.query(`DELETE FROM movie_cast WHERE movie_id = $1`, [movieId]);

  for (let i = 0; i < selected.length; i++) {
    const c = selected[i];
    const profileUrl = c.profile_path
      ? `https://image.tmdb.org/t/p/w300${c.profile_path}`
      : null;

    await pool.query(
      `INSERT INTO movie_cast (movie_id, actor_name, character_name, order_index, tmdb_actor_id, profile_url)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [movieId, c.name, c.character, i + 1, c.id, profileUrl]
    );
  }

  console.log(`✅ Imported: ${title} (${year})`);
  return title;
}

async function main() {
  let totalImported = 0;
  let totalSkipped = 0;

  for (let year = CURRENT_YEAR; year >= START_YEAR; year--) {
    console.log(`\n📅 Processing year ${year}...`);

    const pagesForYear = year === CURRENT_YEAR ? CURRENT_YEAR_PAGES : PAGES_PER_YEAR;
    for (let page = 1; page <= pagesForYear; page++) {
      await sleep(DELAY_MS);
      let movies;
      try {
        movies = await fetchDiscoverPage(year, page);
      } catch (err) {
        console.warn(`Failed to fetch discover page ${page} for ${year}: ${err.message}`);
        continue;
      }

      if (!movies.length) break;

      for (const movie of movies) {
        try {
          const result = await importOne(movie.id);
          if (result) totalImported++;
          else totalSkipped++;
        } catch (err) {
          console.warn(`Skipping ${movie.title}: ${err.message}`);
          totalSkipped++;
        }
      }
    }
  }

  console.log(`\n🎬 Done! Imported: ${totalImported}, Skipped: ${totalSkipped}`);
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
