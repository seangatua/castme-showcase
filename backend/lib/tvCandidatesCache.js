// lib/tvCandidatesCache.js — same stale-while-revalidate pattern as
// movieCandidatesCache.js, kept as a separate file since each cache has
// exactly one consumer (search-movies vs. tv/search-shows).
const supabase = require("./supabaseClient");

let tvCandidatesCache = { data: null, expiresAt: 0, refreshing: false };
async function refreshTvCandidates() {
  const { data, error } = await supabase
    .from("tv_shows")
    .select("id, title, year, end_year, number_of_seasons, status, title_normalized");
  if (error) throw error;
  tvCandidatesCache = { data, expiresAt: Date.now() + 5 * 60 * 1000, refreshing: false };
  return data;
}
async function getTvCandidates() {
  if (!tvCandidatesCache.data) return refreshTvCandidates();
  if (Date.now() >= tvCandidatesCache.expiresAt && !tvCandidatesCache.refreshing) {
    tvCandidatesCache.refreshing = true;
    refreshTvCandidates().catch((err) => {
      console.error("[fuzzy-cache] tv_shows background refresh failed:", err);
      tvCandidatesCache.refreshing = false;
    });
  }
  return tvCandidatesCache.data;
}

// Warm the cache at startup so the first real fuzzy-fallback request after
// a deploy doesn't pay the cold fetch either.
getTvCandidates().catch((err) => console.error("[fuzzy-cache] tv_shows warm-up failed:", err));

module.exports = { getTvCandidates, refreshTvCandidates };
