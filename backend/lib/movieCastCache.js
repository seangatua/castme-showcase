// lib/movieCastCache.js — DB-cache-first DEEPENED cast lookup for Six
// Degrees' pathfinding graph. This is the reverse edge Bot Replay never
// needed (it only ever walks actor -> films); this walks film -> cast.
//
// Deliberately NOT top-6 (too shallow for creative paths) and NOT full
// cast (unbounded — a single blockbuster can credit 100+ people, mostly
// background/bit-parts irrelevant to a connection game). The rule: include
// a cast member if EITHER they're high-billed in THIS film (order <
// TOP_BILLING_CAP), OR they're independently famous even at low billing
// (a now-famous person in a small early role -- the "Bettany, Serkis"
// case) -- checked only up to EXTENDED_CHECK_CAP, since true background
// territory past that is never worth an extra TMDB call to rule out.
//
// TOP_BILLING_CAP was originally 12; raised to 20 after a real gap it
// surfaced: Leo Woodall is genuinely credited (a named role, not an
// extra) at order 19 of 107 in Cherry, but his live TMDB popularity score
// (2.9) sits well under ACTOR_POPULARITY_FLOOR, so neither clause caught
// him -- a real, well-known connection the game rejected. Billing order
// is the film's own stable, structural ranking; TMDB's popularity score
// is a volatile, trending-search metric that can drift far below what a
// named/billed role actually deserves -- leaning more on the former
// avoids this class of false rejection without loosening the popularity
// floor (which would let in far more marginal low-billed actors overall).
const supabase = require("./supabaseClient");
const { tmdbGet } = require("./tmdbClient");
const { getActorPopularity } = require("./actorCreditsCache");

const FAILED_RETRY_COOLDOWN_MS = 60 * 60_000;
const TOP_BILLING_CAP = 20;
const EXTENDED_CHECK_CAP = 40;
const ACTOR_POPULARITY_FLOOR = 10;

const IMAGE_BASE = "https://image.tmdb.org/t/p/w300"; // matches the profile-image convention used everywhere else in this backend

const EMPTY_RESULT = { cast: [], popularity: 0, voteCount: 0, title: null, posterUrl: null };

// Returns { cast, popularity, voteCount, title, posterUrl } -- cast is the
// deepened Six-Degrees-eligible list (each entry now also carrying
// profileUrl, for the map's waypoint photos); popularity/voteCount/title/
// posterUrl are the FILM's own metadata, fetched in the same TMDB call via
// append_to_response=credits (same combined-call pattern already used by
// scripts/importMovies.js) rather than a second round-trip.
async function getMovieCast(tmdbMovieId) {
  const { data: row } = await supabase
    .from("movie_cast_cache")
    .select("status, cast_members, popularity, vote_count, title, poster_path, fetched_at")
    .eq("tmdb_movie_id", tmdbMovieId)
    .maybeSingle();

  if (row?.status === "ok") {
    return {
      cast: row.cast_members || [],
      popularity: row.popularity ?? 0,
      voteCount: row.vote_count ?? 0,
      title: row.title,
      posterUrl: row.poster_path ? `${IMAGE_BASE}${row.poster_path}` : null,
    };
  }

  if (row?.status === "failed") {
    const failedAt = row.fetched_at ? new Date(row.fetched_at).getTime() : 0;
    if (Date.now() - failedAt < FAILED_RETRY_COOLDOWN_MS) return EMPTY_RESULT;
  }

  try {
    const data = await tmdbGet(`/movie/${tmdbMovieId}?append_to_response=credits`);
    const rawCast = (data.credits?.cast || []).slice().sort((a, b) => (a.order ?? 999) - (b.order ?? 999));

    const guaranteed = rawCast.slice(0, TOP_BILLING_CAP);
    const candidates = rawCast.slice(TOP_BILLING_CAP, EXTENDED_CHECK_CAP);

    const candidatePopularities = await Promise.all(
      candidates.map((p) => getActorPopularity(p.id))
    );
    const famousLowBilled = candidates.filter((_, i) => candidatePopularities[i] >= ACTOR_POPULARITY_FLOOR);

    const cast = [...guaranteed, ...famousLowBilled].map((p) => ({
      tmdbActorId: p.id,
      name: p.name,
      order: p.order,
      profileUrl: p.profile_path ? `${IMAGE_BASE}${p.profile_path}` : null,
    }));
    const popularity = data.popularity ?? 0;
    const voteCount = data.vote_count ?? 0;
    const title = data.title ?? null;
    const posterPath = data.poster_path ?? null;

    await supabase.from("movie_cast_cache").upsert(
      {
        tmdb_movie_id: tmdbMovieId,
        cast_members: cast,
        popularity,
        vote_count: voteCount,
        title,
        poster_path: posterPath,
        status: "ok",
        fetched_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      { onConflict: "tmdb_movie_id" }
    );
    return { cast, popularity, voteCount, title, posterUrl: posterPath ? `${IMAGE_BASE}${posterPath}` : null };
  } catch (err) {
    console.error(`[movieCastCache] credits failed for movie ${tmdbMovieId}:`, err.message);
    await supabase.from("movie_cast_cache").upsert(
      { tmdb_movie_id: tmdbMovieId, status: "failed", fetched_at: new Date().toISOString(), updated_at: new Date().toISOString() },
      { onConflict: "tmdb_movie_id" }
    );
    return EMPTY_RESULT;
  }
}

module.exports = { getMovieCast, TOP_BILLING_CAP, EXTENDED_CHECK_CAP, ACTOR_POPULARITY_FLOOR };
