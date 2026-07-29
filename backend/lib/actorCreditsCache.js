// lib/actorCreditsCache.js — DB-cache-first actor filmography lookup for the
// live bot solver. Mirrors castme_bot_precompute_db.py's in-process `_cache`
// dict, but persistent across restarts and shared across every puzzle an
// actor appears in.
const supabase = require("./supabaseClient");
const { tmdbGet } = require("./tmdbClient");

// Don't re-hammer TMDB for an actor whose lookup just failed/429-exhausted
// within the last hour.
const FAILED_RETRY_COOLDOWN_MS = 60 * 60_000;

const MEDIA = {
  movie: { endpoint: "movie_credits", titleKey: "title", dateKey: "release_date" },
  tv: { endpoint: "tv_credits", titleKey: "name", dateKey: "first_air_date" },
};

// Mirrors Python's `out[int(m["id"])] = {...}` dict comprehension over
// data["cast"] — last cast-array occurrence of a given movie id wins,
// duplicates collapse to one entry (rare, e.g. recast/cameo double-billing).
function normalizeCredits(data, mediaType) {
  const { titleKey, dateKey } = MEDIA[mediaType];
  const cast = data?.cast || [];
  const byId = new Map();
  for (const m of cast) {
    const date = m[dateKey] || "0000";
    byId.set(Number(m.id), {
      id: Number(m.id),
      title: m[titleKey] || m.name || "?",
      popularity: m.popularity ?? 0,
      voteCount: m.vote_count ?? 0,
      year: String(date || "0000").slice(0, 4),
      // raw TMDB poster path — the frontend's getCandidatePoster already
      // prepends the TMDB image host itself, matching how puzzle posters work.
      poster: m.poster_path || null,
    });
  }
  return [...byId.values()];
}

async function getActorCredits(tmdbActorId, mediaType) {
  const statusCol = `${mediaType}_status`;
  const creditsCol = `${mediaType}_credits`;
  const fetchedCol = `${mediaType}_fetched_at`;

  const { data: row } = await supabase
    .from("actor_filmography_cache")
    .select(`${statusCol}, ${creditsCol}, ${fetchedCol}`)
    .eq("tmdb_actor_id", tmdbActorId)
    .maybeSingle();

  if (row?.[statusCol] === "ok") return row[creditsCol] || [];

  if (row?.[statusCol] === "failed") {
    const failedAt = row[fetchedCol] ? new Date(row[fetchedCol]).getTime() : 0;
    if (Date.now() - failedAt < FAILED_RETRY_COOLDOWN_MS) return [];
    // cooldown elapsed — fall through and retry
  }

  try {
    const data = await tmdbGet(`/person/${tmdbActorId}/${MEDIA[mediaType].endpoint}`);
    const credits = normalizeCredits(data, mediaType);
    await supabase.from("actor_filmography_cache").upsert(
      {
        tmdb_actor_id: tmdbActorId,
        [creditsCol]: credits,
        [statusCol]: "ok",
        [fetchedCol]: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      { onConflict: "tmdb_actor_id" }
    );
    return credits;
  } catch (err) {
    console.error(`[actorCreditsCache] ${mediaType} credits failed for actor ${tmdbActorId}:`, err.message);
    await supabase.from("actor_filmography_cache").upsert(
      {
        tmdb_actor_id: tmdbActorId,
        [statusCol]: "failed",
        [fetchedCol]: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      { onConflict: "tmdb_actor_id" }
    );
    // Degrade gracefully — one bad actor doesn't break the whole solve.
    return [];
  }
}

// Actor's own TMDB popularity — a separate endpoint from movie/tv_credits
// (those only carry each CREDIT's popularity, not the person's). Needed by
// Six Degrees' cast-depth rule ("include a low-billed actor anyway if
// they're independently famous"); films already have an equivalent
// (movies.popularity_score), actors never had one until this.
async function getActorPopularity(tmdbActorId) {
  const { data: row } = await supabase
    .from("actor_filmography_cache")
    .select("popularity_status, popularity, popularity_fetched_at")
    .eq("tmdb_actor_id", tmdbActorId)
    .maybeSingle();

  if (row?.popularity_status === "ok") return row.popularity ?? 0;

  if (row?.popularity_status === "failed") {
    const failedAt = row.popularity_fetched_at ? new Date(row.popularity_fetched_at).getTime() : 0;
    if (Date.now() - failedAt < FAILED_RETRY_COOLDOWN_MS) return 0;
  }

  try {
    const data = await tmdbGet(`/person/${tmdbActorId}`);
    const popularity = data.popularity ?? 0;
    await supabase.from("actor_filmography_cache").upsert(
      {
        tmdb_actor_id: tmdbActorId,
        popularity,
        popularity_status: "ok",
        popularity_fetched_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      { onConflict: "tmdb_actor_id" }
    );
    return popularity;
  } catch (err) {
    console.error(`[actorCreditsCache] popularity failed for actor ${tmdbActorId}:`, err.message);
    await supabase.from("actor_filmography_cache").upsert(
      {
        tmdb_actor_id: tmdbActorId,
        popularity_status: "failed",
        popularity_fetched_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      { onConflict: "tmdb_actor_id" }
    );
    return 0;
  }
}

module.exports = { getActorCredits, getActorPopularity };
