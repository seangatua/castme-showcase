// Shared localStorage-only game-result lookups. Every game stores its
// per-day result under `{prefix}-{gameNumber}-{date}`, so these helpers
// parse the key itself for the date rather than needing the puzzle object
// (gameNumber) already loaded — that's what lets the hub show today's
// status for TV/Connections before their tabs have ever been opened.

// The puzzle's "date" is assigned server-side using the browser's local
// timezone (see getClientTimeZone() in api.js), NOT UTC — so "today" here
// must use local calendar-date components too. Using toISOString() (UTC)
// would drift a day off for anyone west of UTC for a chunk of every day
// (US timezones: from local afternoon/evening until local midnight, UTC
// has already rolled to tomorrow), matching the wrong day's saved result.
function todayLocalDateStr() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function getLocalResults(prefix = "casted-v2") {
  const results = {};
  try {
    const prefixParts = prefix.split("-").length; // casted-v2 = 2, casted-tv-v2 = 3
    const keys = Object.keys(localStorage).filter((k) => k.startsWith(`${prefix}-`));
    for (const key of keys) {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const data = JSON.parse(raw);
      const parts = key.split("-");
      const date = parts.slice(prefixParts + 1).join("-"); // +1 skips gameNumber
      if (date && data?.status && data.status !== "playing") {
        const guessesUsed = (data.attemptStates || []).filter((s) => s && s !== "empty").length;
        // Connections stores `mistakes` instead of `attemptStates` — carry
        // both through so callers can pick whichever applies to that game.
        results[date] = { status: data.status, guessesUsed, mistakes: data.mistakes };
      }
    }
  } catch {}
  return results;
}

export function getTodayLocalStatus(prefix) {
  const results = getLocalResults(prefix);
  const todayStr = todayLocalDateStr();
  return results[todayStr] || null; // { status, guessesUsed, mistakes } | null
}

// Unlike getLocalResults (which only surfaces finished games), this returns
// today's raw stored state regardless of status — including "playing" — so
// callers can render in-progress info (e.g. a hub card showing how far
// along an unfinished puzzle is) without needing the puzzle/gameNumber
// already loaded.
export function getTodayLocalState(prefix) {
  try {
    const prefixParts = prefix.split("-").length;
    const todayStr = todayLocalDateStr();
    const keys = Object.keys(localStorage).filter((k) => k.startsWith(`${prefix}-`));
    for (const key of keys) {
      const parts = key.split("-");
      const date = parts.slice(prefixParts + 1).join("-");
      if (date !== todayStr) continue;
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const data = JSON.parse(raw);
      if (!data?.status) continue;
      return data;
    }
  } catch {}
  return null;
}
