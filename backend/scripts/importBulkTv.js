require("dotenv").config();
const fetch = require("node-fetch");
const { Pool } = require("pg");

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

const TMDB_API_KEY = process.env.TMDB_API_KEY;

// =========================
// CONFIG
// =========================
const CURRENT_YEAR = new Date().getFullYear();
const START_YEAR = 1980;

// Discovery quality controls
const MIN_VOTE_COUNT = 1000;
const MIN_VOTE_AVERAGE = 8.0;
const MIN_POPULARITY = 4;
const PAGES_PER_YEAR = 40;
const DELAY_MS = 250;

// Regular-cast filtering
const MIN_REGULAR_EPISODES = 4;
const MIN_REGULAR_SEASONS = 1;
const MIN_CAST_WITH_IMAGES = 4;

// Puzzle seeding
const START_PUZZLE_DATE = "2026-03-16"; // change this
const REBUILD_PUZZLES = false;
const SHUFFLE_PUZZLES = true;

// Genre exclusions
// 10763 = News
// 10764 = Reality
// 10767 = Talk
const EXCLUDED_GENRES = "10763,10764,10767";

// Optional language restriction
// Set to something like "en" if you only want English-language shows
const ORIGINAL_LANGUAGE = ""; // "" = no filter

// Optional hard exclusions by title
const TITLE_BLACKLIST = [
  "The Oscars",
  "WWE Raw",
  "WWE SmackDown",
];

// =========================
// HELPERS
// =========================
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function addDays(dateStr, days) {
  const d = new Date(`${dateStr}T00:00:00`);
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function shuffleArray(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function normalizeTitle(title) {
  return String(title || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function isBlacklistedTitle(title) {
  const normalized = normalizeTitle(title);
  return TITLE_BLACKLIST.some(
    (blocked) => normalizeTitle(blocked) === normalized
  );
}

function buildPosterUrl(path, size = "w500") {
  if (!path) return null;
  return `https://image.tmdb.org/t/p/${size}${path}`;
}

function dedupeCharacters(roles) {
  const seen = new Set();
  const out = [];

  for (const role of roles || []) {
    const character = (role.character || "").trim();
    if (!character) continue;

    const key = character.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(character);
    }
  }

  return out;
}

// =========================
// TV CAST SCORING
// =========================
function getSeasonCount(actor) {
  const roles = Array.isArray(actor.roles) ? actor.roles : [];
  return roles.length;
}

function getEpisodeCount(actor) {
  return actor.total_episode_count ?? 0;
}

function scoreTvActor(actor) {
  const totalEpisodes = getEpisodeCount(actor);
  const seasonCount = getSeasonCount(actor);
  const order = actor.order ?? 999;
  const popularity = actor.popularity ?? 0;

  // Episode count dominates because you want actual regulars.
  return (
    totalEpisodes * 100 +
    seasonCount * 30 +
    Math.max(0, 20 - order) * 2 +
    popularity * 0.15
  );
}

function isLikelyRegular(actor) {
  if (!actor) return false;
  if (actor.known_for_department !== "Acting") return false;
  if (!actor.name) return false;
  if (!actor.profile_path) return false;

  const totalEpisodes = getEpisodeCount(actor);
  const seasonCount = getSeasonCount(actor);

  if (totalEpisodes < MIN_REGULAR_EPISODES) return false;
  if (seasonCount < MIN_REGULAR_SEASONS) return false;

  return true;
}

function pickTopSixRegulars(details) {
  const fullCast = details?.aggregate_credits?.cast || [];

  const candidates = fullCast
    .filter(isLikelyRegular)
    .map((actor) => {
      const characters = dedupeCharacters(actor.roles);
      return {
        ...actor,
        total_episode_count: getEpisodeCount(actor),
        season_count: getSeasonCount(actor),
        character_name: characters[0] || null,
        all_characters: characters,
        _score: scoreTvActor(actor),
      };
    })
    .sort((a, b) => {
      if (b._score !== a._score) return b._score - a._score;
      if (b.total_episode_count !== a.total_episode_count) {
        return b.total_episode_count - a.total_episode_count;
      }
      if (b.season_count !== a.season_count) {
        return b.season_count - a.season_count;
      }
      return (a.order ?? 999) - (b.order ?? 999);
    });

  return candidates.slice(0, 6);
}

// =========================
// TMDB FETCHERS
// =========================
async function fetchDiscoverPage(year, page) {
  const params = new URLSearchParams({
    api_key: TMDB_API_KEY,
    language: "en-US",
    sort_by: "popularity.desc",
    include_adult: "false",
    include_null_first_air_dates: "false",
    "first_air_date.gte": `${year}-01-01`,
    "first_air_date.lte": `${year}-12-31`,
    "vote_count.gte": String(MIN_VOTE_COUNT),
    "vote_average.gte": String(MIN_VOTE_AVERAGE),
    without_genres: EXCLUDED_GENRES,
    page: String(page),
  });

  if (ORIGINAL_LANGUAGE) {
    params.set("with_original_language", ORIGINAL_LANGUAGE);
  }

  const url = `https://api.themoviedb.org/3/discover/tv?${params.toString()}`;
  const res = await fetch(url);

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Discover TV failed (${res.status}): ${text}`);
  }

  const data = await res.json();
  return data.results || [];
}

async function fetchShowDetails(tmdbId) {
  const params = new URLSearchParams({
    api_key: TMDB_API_KEY,
    language: "en-US",
    append_to_response: "aggregate_credits,external_ids",
  });

  const url = `https://api.themoviedb.org/3/tv/${tmdbId}?${params.toString()}`;
  const res = await fetch(url);

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`TV details failed for ${tmdbId} (${res.status}): ${text}`);
  }

  return res.json();
}

// =========================
// DB LOOKUPS
// =========================
async function getExistingShowByTmdbId(tmdbId) {
  const res = await pool.query(
    `select id, title from tv_shows where tmdb_id = $1 limit 1`,
    [tmdbId]
  );
  return res.rows[0] || null;
}

// Optional duplicate guard across same title/year.
// Useful if TMDB has weird duplicate entries.
async function getExistingShowByTitleYear(title, year) {
  const res = await pool.query(
    `select id, title, year
     from tv_shows
     where lower(title) = lower($1)
       and (
         (year is null and $2::int is null)
         or year = $2
       )
     limit 1`,
    [title, year]
  );
  return res.rows[0] || null;
}

// =========================
// IMPORT LOGIC
// =========================
function shouldSkipShow(details) {
  const title = details.name || details.original_name || null;
  const popularity = details.popularity ?? 0;
  const voteCount = details.vote_count ?? 0;
  const voteAverage = details.vote_average ?? 0;
  const status = (details.status || "").toLowerCase();

  if (!title) return "missing title";
  if (isBlacklistedTitle(title)) return "blacklisted title";
  if (popularity < MIN_POPULARITY) return "low popularity";
  if (voteCount < MIN_VOTE_COUNT) return "low vote count";
  if (voteAverage < MIN_VOTE_AVERAGE) return "low vote average";

  if (status.includes("planned")) return "planned show";
  if (status.includes("rumored")) return "rumored show";

  if ((details.number_of_episodes ?? 0) < 6) {
    return "too few episodes";
  }

  return null;
}

async function upsertShow(details) {
  const tmdbId = details.id;
  const title = details.name;
  const year = details.first_air_date
    ? Number(details.first_air_date.slice(0, 4))
    : null;
  const endYear = details.last_air_date && details.status !== "Returning Series"
    ? Number(details.last_air_date.slice(0, 4))
    : null;
  const posterUrl = buildPosterUrl(details.poster_path, "w500");
  const popularityScore = details.popularity ?? null;
  const imdbId = details.external_ids?.imdb_id ?? null;
  const numberOfSeasons = details.number_of_seasons ?? null;
  const numberOfEpisodes = details.number_of_episodes ?? null;
  const status = details.status ?? null;
  const creator = (details.created_by || []).map((c) => c.name).join(", ") || null;
  const genres = (details.genres || []).map((g) => g.name).join(", ") || null;

  const existingTmdb = await getExistingShowByTmdbId(tmdbId);
  if (existingTmdb) {
    const res = await pool.query(
      `update tv_shows
       set imdb_id = $2,
           title = $3,
           year = $4,
           poster_url = $5,
           popularity_score = $6,
           number_of_seasons = $7,
           number_of_episodes = $8,
           status = $9,
           end_year = $10,
           genres = $11, 
           creator = $12
       where tmdb_id = $1
       returning id`,
      [
        tmdbId,
        imdbId,
        title,
        year,
        posterUrl,
        popularityScore,
        numberOfSeasons,
        numberOfEpisodes,
        status,
        endYear,
        genres,
        creator,
      ]
    );
    return res.rows[0].id;
  }

  const existingTitleYear = await getExistingShowByTitleYear(title, year);
  if (existingTitleYear) {
    console.log(
      `Skipping duplicate-ish series by title/year: ${title} (${year ?? "?"})`
    );
    return null;
  }

  const res = await pool.query(
    `insert into tv_shows
      (tmdb_id, imdb_id, title, year, poster_url, popularity_score, number_of_seasons, number_of_episodes, status, end_year, genres, creator)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     returning id`,
    [
      tmdbId,
      imdbId,
      title,
      year,
      posterUrl,
      popularityScore,
      numberOfSeasons,
      numberOfEpisodes,
      status,
      endYear,
      genres,
      creator
    ]
  );

  return res.rows[0].id;
}

async function replaceShowCast(showId, selectedCast) {
  await pool.query(`delete from tv_show_cast where show_id = $1`, [showId]);

  for (let i = 0; i < selectedCast.length; i += 1) {
    const actor = selectedCast[i];
    const profileUrl = buildPosterUrl(actor.profile_path, "w300");

    await pool.query(
      `insert into tv_show_cast
        (show_id, actor_name, character_name, order_index, tmdb_actor_id, profile_url, total_episode_count, season_count, cast_score)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        showId,
        actor.name,
        actor.character_name,
        i + 1,
        actor.id,
        profileUrl,
        actor.total_episode_count,
        actor.season_count,
        actor._score,
      ]
    );
  }
}

async function importOne(tmdbId) {
  await sleep(DELAY_MS);

  const details = await fetchShowDetails(tmdbId);
  const title = details.name || details.original_name || `TMDB ${tmdbId}`;

  const skipReason = shouldSkipShow(details);
  if (skipReason) {
    console.log(`Skipping ${title} — ${skipReason}`);
    return { imported: false, skipped: true };
  }

  const selectedCast = pickTopSixRegulars(details);

  if (selectedCast.length < 6) {
    console.log(`Skipping ${title} — not enough true regulars`);
    return { imported: false, skipped: true };
  }

  const imageCount = selectedCast.filter((c) => !!c.profile_path).length;
  if (imageCount < MIN_CAST_WITH_IMAGES) {
    console.log(`Skipping ${title} — not enough cast images`);
    return { imported: false, skipped: true };
  }

  const showId = await upsertShow(details);
  if (!showId) {
    return { imported: false, skipped: true };
  }

  await replaceShowCast(showId, selectedCast);

  console.log(
    `✅ Imported: ${title} | cast: ${selectedCast
      .map((c) => `${c.name} (${c.total_episode_count} eps)`)
      .join(", ")}`
  );

  return { imported: true, skipped: false, showId };
}

// =========================
// PUZZLE SEEDING
// =========================
async function seedTvPuzzles() {
  console.log(`\n🧩 Seeding tv_puzzles...`);

  if (REBUILD_PUZZLES) {
    await pool.query(`truncate table tv_puzzles restart identity`);
    console.log(`Cleared existing tv_puzzles`);
  }

  const res = await pool.query(`
    select
      s.id,
      s.title,
      s.year,
      s.popularity_score,
      s.number_of_episodes,
      s.number_of_seasons,
      count(c.id) as cast_count,
      coalesce(sum(c.total_episode_count), 0) as cast_episode_sum
    from tv_shows s
    join tv_show_cast c on c.show_id = s.id
    group by s.id
    having count(c.id) >= 6
    order by
      cast_episode_sum desc,
      s.popularity_score desc nulls last,
      s.number_of_episodes desc nulls last,
      s.year desc nulls last,
      s.id asc
  `);

  let shows = res.rows;

  if (!shows.length) {
    console.log(`No eligible shows found for puzzle seeding.`);
    return;
  }

  if (SHUFFLE_PUZZLES) {
    // Keeps pool strong, but avoids super predictable front-loading.
    shows = shuffleArray(shows);
  }

  let inserted = 0;

  for (let i = 0; i < shows.length; i += 1) {
    const show = shows[i];
    const puzzleDate = addDays(START_PUZZLE_DATE, i);
    const gameNumber = i + 1;

    await pool.query(
      `insert into tv_puzzles (puzzle_date, game_number, show_id)
       values ($1, $2, $3)
       on conflict (show_id) do nothing`,
      [puzzleDate, gameNumber, show.id]
    );

    inserted += 1;
  }

  console.log(`✅ Seeded ${inserted} TV puzzles starting from ${START_PUZZLE_DATE}`);
}

// =========================
// MAIN
// =========================
async function main() {
  if (!TMDB_API_KEY) {
    throw new Error("Missing TMDB_API_KEY in environment");
  }

  if (!process.env.DATABASE_URL) {
    throw new Error("Missing DATABASE_URL in environment");
  }

  let importedCount = 0;
  let skippedCount = 0;

  for (let year = CURRENT_YEAR; year >= START_YEAR; year -= 1) {
    console.log(`\n📺 Processing year ${year}...`);

    for (let page = 1; page <= PAGES_PER_YEAR; page += 1) {
      await sleep(DELAY_MS);

      let results;
      try {
        results = await fetchDiscoverPage(year, page);
      } catch (error) {
        console.warn(
          `Failed discover fetch for year ${year}, page ${page}: ${error.message}`
        );
        continue;
      }

      if (!results.length) break;

      for (const show of results) {
        try {
          const result = await importOne(show.id);
          if (result.imported) importedCount += 1;
          else skippedCount += 1;
        } catch (error) {
          console.warn(
            `Skipping ${show.name || show.id} due to error: ${error.message}`
          );
          skippedCount += 1;
        }
      }
    }
  }

  console.log(
    `\n🎬 Import complete. Imported: ${importedCount}, Skipped: ${skippedCount}`
  );

  //await seedTvPuzzles();
  await pool.end();
}

main().catch(async (error) => {
  console.error(error);
  try {
    await pool.end();
  } catch (e) {
    // ignore
  }
  process.exit(1);
});