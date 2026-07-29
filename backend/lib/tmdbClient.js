// lib/tmdbClient.js — thin TMDB REST client with 429 backoff, mirroring
// castme_bot_precompute_db.py's retry pattern (up to 4 attempts, 1.5s sleep
// on HTTP 429). Used only by the live bot-solver path (lib/actorCreditsCache.js);
// the offline import scripts keep their own direct fetch calls unchanged.
const fetch = require("node-fetch");

const TMDB_BASE = "https://api.themoviedb.org/3";
const MAX_RETRIES = 4;
const RETRY_DELAY_MS = 1500;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function tmdbGet(path) {
  const apiKey = process.env.TMDB_API_KEY;
  if (!apiKey) throw new Error("TMDB_API_KEY not configured");
  // `path` may already carry its own query string (e.g. "/search/person?query=...") --
  // appending with "?" unconditionally in that case would produce a second
  // "?", which gets parsed as part of the FIRST param's value, silently
  // dropping api_key from the real query and causing a 401.
  const separator = path.includes("?") ? "&" : "?";
  const url = `${TMDB_BASE}${path}${separator}api_key=${apiKey}`;

  let lastErr;
  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    const res = await fetch(url);
    if (res.status === 429) {
      lastErr = new Error(`TMDB 429 for ${path}`);
      await sleep(RETRY_DELAY_MS);
      continue;
    }
    if (!res.ok) throw new Error(`TMDB ${res.status} for ${path}`);
    return res.json();
  }
  throw lastErr || new Error(`TMDB retries exhausted for ${path}`);
}

module.exports = { tmdbGet };
