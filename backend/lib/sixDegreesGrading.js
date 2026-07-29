// lib/sixDegreesGrading.js — post-win scorecard computation. Two metrics,
// Efficiency and Obscurity, each 0-100, combined into one overall Score.
// Win is never gated on any of this (any valid path connecting start->end
// wins, per the accessibility floor) -- this is purely the mastery-layer
// grade shown after.
//
// Efficiency = how close to the true shortest path possible (shortestDegrees,
// the real BFS minimum -- not a "mainstream/obvious" par).
// Obscurity = how much less popular the actors/films used are than the
// puzzle's own canonical (shortest) path -- deliberately hunting for
// obscure connections instead of famous ones scores higher.
//
// All thresholds/weights below are initial, tunable heuristics -- same
// posture as this codebase's existing difficulty tiers (e.g.
// seedConnectionsPuzzles.js's popularity_score tier boundaries, explicitly
// "validated against real win-rate data" only AFTER launch, not perfectly
// calibrated up front). Recalibrate once real player paths exist.
const crypto = require("crypto");
const supabase = require("./supabaseClient");
const { getActorPopularity } = require("./actorCreditsCache");
const { getMovieCast } = require("./movieCastCache");

// Deterministic hash of the ordered type+id sequence -- two players who
// found the exact same path (same actors, same films, same order) get the
// same hash, powering the Rarity share-text stat. Collision risk is
// negligible at this scale (a handful of players per puzzle, not millions).
function hashPath(path) {
  const key = path.map((n) => `${n.type}:${n.tmdbId}`).join("|");
  return crypto.createHash("sha256").update(key).digest("hex").slice(0, 24);
}

// Mean "fame" across every film + actor actually used in a path -- shared
// by both grading (the player's submitted path) and generation-time
// precompute (the canonical path's own reference, see
// seedSixDegreesPuzzles.js's canonical_mean_popularity). Actor popularity
// and film popularity live on very different raw TMDB scales (actors
// average ~0.5, films average ~10 in this app's cache) -- this function
// doesn't try to correct that. It doesn't need to: every caller only ever
// compares two mean-popularity numbers computed the exact same way (a
// player's path vs. the canonical path), so the shared skew cancels out
// in the ratio instead of needing its own normalization.
async function computeMeanPopularity(path) {
  const popularities = await Promise.all(
    path.map(async (node) => {
      if (node.type === "actor") return getActorPopularity(node.tmdbId);
      const { popularity } = await getMovieCast(node.tmdbId); // cache hit in the common case -- already fetched during play/validation
      return popularity;
    })
  );
  return popularities.reduce((a, b) => a + b, 0) / (popularities.length || 1);
}

// 0-100 score: 50 = exactly as popular as the puzzle's own canonical
// (shortest) path -- the "expected" obscurity for this puzzle. Each
// percentage point less popular than that reference nudges the score up
// (more obscure = better); each point more popular nudges it down.
// Falls back to a flat 50 (neutral, can't compare) when the puzzle has no
// canonical_mean_popularity on record (rare edge case, or puzzles
// generated before this field existed).
async function computeObscurityScore(path, canonicalMeanPopularity) {
  const meanPopularity = await computeMeanPopularity(path);
  const rounded = Math.round(meanPopularity * 10) / 10;
  if (!canonicalMeanPopularity || canonicalMeanPopularity <= 0) {
    return { score: 50, meanPopularity: rounded, canonicalMeanPopularity: null };
  }
  const vsCanonicalPercent = Math.round(((canonicalMeanPopularity - meanPopularity) / canonicalMeanPopularity) * 100);
  const score = Math.max(0, Math.min(100, Math.round(50 + vsCanonicalPercent)));
  return {
    score,
    meanPopularity: rounded,
    canonicalMeanPopularity: Math.round(canonicalMeanPopularity * 10) / 10,
    vsCanonicalPercent,
  };
}

const PENALTY_PER_INVALID_ATTEMPT = 5;
const PENALTY_PER_HINT = 15;

// Scored against shortestDegrees -- the real graph-theoretic minimum, not
// a "mainstream path" par -- so Efficiency always means exactly what it
// says: how close to the shortest path possible.
function computeEfficiencyScore({ degreesUsed, shortestDegrees, invalidAttempts, hintsUsed }) {
  const lengthRatio = Math.min(1, shortestDegrees / Math.max(1, degreesUsed));
  const attemptPenalty = invalidAttempts * PENALTY_PER_INVALID_ATTEMPT;
  const hintPenalty = hintsUsed * PENALTY_PER_HINT;
  const score = Math.max(0, Math.round(100 * lengthRatio - attemptPenalty - hintPenalty));
  return { score, degreesUsed, shortestDegrees, over: degreesUsed - shortestDegrees };
}

// Below this many total submissions, a "X% of players found this" reading
// is just sample-size noise (1 match out of 3 submissions reads as "33%
// rare," which isn't a real signal) -- percentReliable tells the caller
// when to show the percent vs. the raw "N of M players" count instead.
const MIN_SUBMISSIONS_FOR_PERCENT = 15;

// Increments this exact path's submission count for the puzzle, then
// returns what % of all submissions (including this one) match it --
// "only X% of players found this path" (share-text only; no longer a
// displayed scorecard metric).
async function recordAndGetRarity({ gameNumber, pathHash }) {
  const { data: existing } = await supabase
    .from("six_degrees_path_frequency")
    .select("submit_count")
    .eq("game_number", gameNumber)
    .eq("path_hash", pathHash)
    .maybeSingle();

  const newCount = (existing?.submit_count || 0) + 1;
  await supabase.from("six_degrees_path_frequency").upsert(
    { game_number: gameNumber, path_hash: pathHash, submit_count: newCount, updated_at: new Date().toISOString() },
    { onConflict: "game_number,path_hash" }
  );

  const { data: allRows } = await supabase
    .from("six_degrees_path_frequency")
    .select("submit_count")
    .eq("game_number", gameNumber);

  const totalSubmissions = (allRows || []).reduce((sum, r) => sum + r.submit_count, 0);
  const percent = totalSubmissions > 0 ? Math.round((newCount / totalSubmissions) * 100) : 100;
  return { percent, matchingCount: newCount, totalSubmissions, percentReliable: totalSubmissions >= MIN_SUBMISSIONS_FOR_PERCENT };
}

// Full scorecard for a completed game. Callers pass the player's actual
// submitted path (already server-validated hop by hop as they played), the
// puzzle's precomputed shortestDegrees/canonicalMeanPopularity, and the
// play session's invalid-attempt/hint counters.
async function gradeCompletedPath({
  gameNumber,
  path,
  shortestDegrees,
  canonicalMeanPopularity,
  invalidAttempts,
  hintsUsed,
}) {
  const degreesUsed = path.filter((n) => n.type === "film").length;
  const pathHash = hashPath(path);

  const [obscurity, rarity] = await Promise.all([
    computeObscurityScore(path, canonicalMeanPopularity),
    recordAndGetRarity({ gameNumber, pathHash }),
  ]);
  const efficiency = computeEfficiencyScore({ degreesUsed, shortestDegrees, invalidAttempts, hintsUsed });

  // If every hop (or more) came from a hint, the player didn't actually
  // find any of the path themselves. computeEfficiencyScore's hint penalty
  // (15/hint) does NOT reliably floor at 0 on its own -- a short, fully-
  // hinted path (e.g. 2 hops, 2 hints, no invalid attempts) still scores
  // 100 - 30 = 70 -- and Obscurity is graded independently of hintsUsed
  // entirely, so it's never affected by hints at all. Previously only
  // combinedScore was zeroed here, which let the raw (nonzero) efficiency/
  // obscurity scores leak into every OTHER consumer of this grading object
  // -- routes/sixDegrees.js's isNewBest check and best_efficiency_score
  // tracking both read grading.efficiency.score directly, so a fully
  // hint-carried run could silently overwrite a player's real best, and
  // the frontend's own stat cards showed a self-contradictory "Efficiency
  // 70/100" next to "Score: 0". Zeroing the sub-scores themselves (not
  // just the combined one) means every consumer gets the correct answer
  // without needing to separately remember to check hintCarried.
  const hintCarried = hintsUsed >= degreesUsed;
  if (hintCarried) {
    efficiency.score = 0;
    obscurity.score = 0;
  }
  const combinedScore = hintCarried ? 0 : Math.round((efficiency.score + obscurity.score) / 2);

  return { degreesUsed, pathHash, efficiency, obscurity, combinedScore, hintCarried, rarity };
}

module.exports = {
  hashPath,
  computeMeanPopularity,
  computeObscurityScore,
  computeEfficiencyScore,
  recordAndGetRarity,
  gradeCompletedPath,
  MIN_SUBMISSIONS_FOR_PERCENT,
};
