// lib/fuzzySearch.js
//
// Matches the `title_normalized` GENERATED column added by
// add_normalized_title_search.sql (lower + strip everything but a-z0-9) —
// so a search for "monster in law" or "dont" finds "Monster-in-Law" or
// "Don't" without needing the exact punctuation.
function normalizeForSearch(str) {
  return str.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

// Rudimentary fuzzy search fallback — only invoked when the exact ILIKE
// substring match finds nothing, so a typo doesn't leave a player with zero
// dropdown results. The final answer check elsewhere is still an exact ID
// comparison (players select a title, they don't type a freeform answer),
// so no fuzziness belongs there — this only helps *find* the title.
// Restricted Damerau-Levenshtein (adds adjacent-transposition as a single
// edit, on top of plain insert/delete/substitute) — a swapped pair of
// letters ("mnoster" for "monster") is one of the most common typo shapes,
// and plain Levenshtein charges 2 for it instead of 1, which was enough to
// push real typos outside the match threshold in testing. Only needs the
// last 2 rows of DP history, so this stays 3 rolling arrays (not a full
// matrix) — a full-matrix version was tried first and measured ~3x slower
// per fuzzyFallback pass (150ms vs 40ms over all 7,605 movies) purely from
// the extra per-call array-of-arrays allocation, not from the algorithm.
function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev2 = new Array(n + 1).fill(0);
  let prev = new Array(n + 1);
  let curr = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        curr[j] = Math.min(curr[j], prev2[j - 2] + 1);
      }
    }
    [prev2, prev, curr] = [prev, curr, prev2];
  }
  return prev[n];
}

// Slides a window of ~query-length across the (much longer) title and
// returns the best edit distance found, so a typo anywhere inside a long
// multi-word title is still caught, not just a typo'd whole-title match.
function bestFuzzyDistance(query, title) {
  const qLen = query.length;
  let best = levenshtein(query, title);
  const minWin = Math.max(1, qLen - 1);
  const maxWin = qLen + 1;
  for (let winLen = minWin; winLen <= maxWin; winLen++) {
    for (let start = 0; start + winLen <= title.length; start++) {
      const dist = levenshtein(query, title.slice(start, start + winLen));
      if (dist < best) best = dist;
      if (best === 0) return 0;
    }
  }
  return best;
}

// Short queries need a much tighter allowance: e.g. Math.ceil(3 * 0.34) = 2
// on a 3-char string would accept almost anything as a "match" and bury the
// real result in noise. Tiered instead of a flat ratio for that reason.
function fuzzyThreshold(len) {
  if (len <= 4) return 1;
  if (len <= 7) return 2;
  return 3;
}

function fuzzyFallback(candidates, query, limit) {
  const normQuery = normalizeForSearch(query);
  const threshold = fuzzyThreshold(normQuery.length);
  const scored = [];
  for (const c of candidates) {
    if (!c.title_normalized) continue;
    const dist = bestFuzzyDistance(normQuery, c.title_normalized);
    if (dist <= threshold) scored.push({ ...c, _dist: dist });
  }
  scored.sort((a, b) => a._dist - b._dist || a.title.localeCompare(b.title));
  return scored.slice(0, limit);
}

module.exports = { normalizeForSearch, levenshtein, bestFuzzyDistance, fuzzyThreshold, fuzzyFallback };
