// lib/ttlCache.js — generic in-memory TTL cache, stale-while-revalidate.
// Same shape as lib/movieCandidatesCache.js / lib/tvCandidatesCache.js,
// generalized so routes with an identical caching need (a handful of
// archive lists + the puzzle-of-the-day fetch, see routes/archive.js,
// routes/tv.js, routes/connections.js, routes/puzzle.js) don't each
// reimplement the same Map/TTL bookkeeping — same "shared factory, named
// per-consumer instances" pattern as lib/rateLimiters.js's makeLimiter.
const isTest = () => process.env.NODE_ENV === "test";

// Single cached value (e.g. one archive list).
function makeCache({ ttlMs, fetch }) {
  let entry = null; // null = never fetched; presence, not truthiness, of
  let refreshing = false; // `entry.data` is what "cached" means — a falsy
  // fetched value (null, false, "") must still count as a cache hit.

  async function refresh() {
    const data = await fetch();
    entry = { data, expiresAt: Date.now() + ttlMs };
    refreshing = false;
    return data;
  }

  return {
    async get() {
      if (isTest()) return fetch();
      if (!entry) return refresh();
      if (Date.now() >= entry.expiresAt && !refreshing) {
        refreshing = true;
        refresh().catch((err) => {
          console.error("[ttlCache] background refresh failed:", err);
          refreshing = false;
        });
      }
      return entry.data;
    },
  };
}

// Per-key cached values (e.g. one puzzle per calendar date).
function makeKeyedCache({ ttlMs, fetch }) {
  const entries = new Map(); // key -> { data, expiresAt, refreshing }

  async function refresh(key) {
    const data = await fetch(key);
    entries.set(key, { data, expiresAt: Date.now() + ttlMs, refreshing: false });
    return data;
  }

  return {
    async get(key) {
      if (isTest()) return fetch(key);
      const entry = entries.get(key);
      if (!entry) return refresh(key);
      if (Date.now() >= entry.expiresAt && !entry.refreshing) {
        entry.refreshing = true;
        refresh(key).catch((err) => {
          console.error("[ttlCache] background refresh failed:", err);
          entry.refreshing = false;
        });
      }
      return entry.data;
    },
  };
}

module.exports = { makeCache, makeKeyedCache };
