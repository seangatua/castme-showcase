// routes/sixDegrees.js
//
// Security note: canonical_path and shortest_degrees are the entire
// answer key + grading reference for this game — they're cached and read
// server-side only (hint engine, apply-result grading) and are NEVER
// included in any response body. The /puzzle response only ever reveals
// the start/end actors, which is the puzzle's premise, not its answer.
//
// No-loss model: there is no losing state. A player keeps submitting hop
// claims until they connect start->end; invalid claims count against the
// Efficiency grade (see lib/sixDegreesGrading.js) but never end the game.
// apply-result therefore re-validates the WHOLE submitted path server-side
// (unlike the other three modes, which only ever check one guess against
// a stored answer) — a forged path posted directly to this endpoint would
// otherwise let a client fabricate an arbitrarily short/efficient result.
const express = require("express");
const { formatInTimeZone } = require("date-fns-tz");
const supabase = require("../lib/supabaseClient");
const { isWithinFreeWindow, zonedTodayYYYYMMDD, addZonedDays } = require("../lib/dateUtils");
const { getEntitlements } = require("../lib/entitlements");
const { sixDegreesActionLimiter } = require("../lib/rateLimiters");
const { makeCache, makeKeyedCache } = require("../lib/ttlCache");
const { tmdbGet } = require("../lib/tmdbClient");
const { getMovieCast } = require("../lib/movieCastCache");
const { getActorCredits } = require("../lib/actorCreditsCache");
const { normalizeForSearch, fuzzyFallback } = require("../lib/fuzzySearch");
const { findNextHopTowardTarget, DEFAULT_TITLE_VOTE_FLOOR } = require("../lib/sixDegreesGraphResolver");
const { gradeCompletedPath, MIN_SUBMISSIONS_FOR_PERCENT } = require("../lib/sixDegreesGrading");

const router = express.Router();

const DEFAULT_STATS = {
  total_games: 0,
  current_streak: 0,
  best_streak: 0,
  last_game_number: null,
  best_efficiency_score: null,
};

// Identical for every caller — safe to cache the whole mapped list, same
// pattern as routes/connections.js's connectionsArchiveCache. Start/end
// actor names are the puzzle's premise (already shown on the puzzle
// screen), not its answer, so including them here isn't a spoiler the
// way movie titles would be for Connections.
const sixDegreesArchiveCache = makeCache({
  ttlMs: 5 * 60_000,
  fetch: async () => {
    const { data, error } = await supabase
      .from("six_degrees_puzzles")
      .select("game_number, puzzle_date, start_actor_name, end_actor_name")
      .lte("puzzle_date", new Date().toISOString().slice(0, 10))
      .order("puzzle_date", { ascending: false });

    if (error) throw error;

    return (data || []).map((p) => ({
      gameNumber: p.game_number,
      date: typeof p.puzzle_date === "string" ? p.puzzle_date.slice(0, 10) : new Date(p.puzzle_date).toISOString().slice(0, 10),
      startActorName: p.start_actor_name,
      endActorName: p.end_actor_name,
    }));
  },
});

// Caches the full puzzle row (including the server-only canonical_path /
// shortest_degrees) keyed by date — the entitlement gate and response
// stripping stay outside the cache, evaluated fresh per request. Same
// pattern as routes/puzzle.js / routes/connections.js.
const sixDegreesPuzzleDataCache = makeKeyedCache({
  ttlMs: 5 * 60_000,
  fetch: async (targetDate) => {
    const { data, error } = await supabase
      .from("six_degrees_puzzles")
      .select("*")
      .eq("puzzle_date", targetDate)
      .limit(1)
      .single();
    if (error || !data) return null;
    return data;
  },
});

async function getPuzzleByGameNumber(gameNumber) {
  const { data, error } = await supabase
    .from("six_degrees_puzzles")
    .select("*")
    .eq("game_number", gameNumber)
    .maybeSingle();
  if (error || !data) return null;
  return data;
}

function toPublicActor(tmdbId, name, profileUrl) {
  return { tmdbActorId: tmdbId, name, profileUrl };
}

// ---------- /api/six-degrees/puzzle ----------
router.get("/api/six-degrees/puzzle", async (req, res) => {
  try {
    const dayParam = req.query.day || "today";
    const tzRaw = (req.query.tz || "").trim();
    const resolvedTz = tzRaw || "UTC";
    const anonId = (req.query.anonId || "").trim();
    const todayStr = tzRaw ? zonedTodayYYYYMMDD(resolvedTz) : formatInTimeZone(new Date(), "UTC", "yyyy-MM-dd");

    let targetDate;
    if (dayParam === "yesterday") {
      targetDate = addZonedDays(todayStr, resolvedTz, -1);
    } else if (dayParam === "today") {
      targetDate = todayStr;
    } else {
      targetDate = dayParam.slice(0, 10);
    }

    if (targetDate > todayStr) {
      return res.status(404).json({ error: `Six Degrees puzzle not found for date ${targetDate}` });
    }

    const puzzleData = await sixDegreesPuzzleDataCache.get(targetDate);
    if (!puzzleData) {
      return res.status(404).json({ error: `Six Degrees puzzle not found for date ${targetDate}` });
    }

    const isArchive = dayParam !== "today";
    if (isArchive && !isWithinFreeWindow(puzzleData.puzzle_date, 2)) {
      const ent = await getEntitlements(anonId);
      if (!ent.hasArchive) {
        return res.status(403).json({
          locked: true,
          reason: "premium_archive",
          message: "This archive puzzle is part of CastMe Premium.",
        });
      }
    }

    if (req.query.source !== "admin-dashboard") {
      console.log(`[six-degrees-puzzle-request]${isArchive ? "[ARCHIVE]" : ""}`, {
        day: dayParam,
        targetDate,
        gameNumber: puzzleData.game_number,
      });
    }

    let existingResult = null;
    if (dayParam === "today" && anonId) {
      const { data: existing } = await supabase
        .from("six_degrees_player_games")
        .select("degrees_used, hints_used, invalid_attempts, efficiency_score, path, grading")
        .eq("anon_id", anonId)
        .eq("game_number", puzzleData.game_number)
        .maybeSingle();
      if (existing) {
        existingResult = {
          degreesUsed: existing.degrees_used,
          hintsUsed: existing.hints_used,
          invalidAttempts: existing.invalid_attempts,
          efficiencyScore: existing.efficiency_score,
          path: existing.path,
          // Rows written before this column existed have grading=null --
          // the frontend falls back to its bare-summary result screen for
          // those, same as it always did.
          grading: existing.grading || null,
        };
      }
    }

    res.json({
      gameNumber: puzzleData.game_number,
      date: puzzleData.puzzle_date,
      startActor: toPublicActor(puzzleData.start_tmdb_actor_id, puzzleData.start_actor_name, puzzleData.start_profile_url),
      endActor: toPublicActor(puzzleData.end_tmdb_actor_id, puzzleData.end_actor_name, puzzleData.end_profile_url),
      existingResult,
    });
  } catch (err) {
    console.error("Error in /api/six-degrees/puzzle:", err);
    res.status(500).json({ error: "Failed to load puzzle" });
  }
});

// ---------- /api/six-degrees/search-actors ----------
router.get("/api/six-degrees/search-actors", sixDegreesActionLimiter, async (req, res) => {
  const started = Date.now();
  try {
    const q = (req.query.query || "").trim();
    if (q.length < 2) return res.json([]);

    const { data: localRows, error: localError } = await supabase
      .from("movie_cast")
      .select("tmdb_actor_id, actor_name, profile_url")
      .not("tmdb_actor_id", "is", null)
      .ilike("actor_name", `%${q}%`)
      .limit(50);

    if (localError) console.error("[six-degrees-search-actors] local lookup error:", localError);

    const seen = new Map();
    for (const row of localRows || []) {
      if (!seen.has(row.tmdb_actor_id)) {
        seen.set(row.tmdb_actor_id, { tmdbActorId: row.tmdb_actor_id, name: row.actor_name, profileUrl: row.profile_url });
      }
    }

    // Local pool is only every credited actor already in this app's own
    // movies/tv_shows tables — thin for anyone not in a puzzle's existing
    // cast. Fall back to a live TMDB person search when the local hit
    // count is low, same "cache-first, live fallback on miss" posture as
    // lib/movieCastCache.js.
    if (seen.size < 5) {
      try {
        const tmdbData = await tmdbGet(`/search/person?query=${encodeURIComponent(q)}`);
        for (const person of tmdbData.results || []) {
          if (person.known_for_department && person.known_for_department !== "Acting") continue;
          if (!seen.has(person.id)) {
            seen.set(person.id, {
              tmdbActorId: person.id,
              name: person.name,
              profileUrl: person.profile_path ? `https://image.tmdb.org/t/p/w300${person.profile_path}` : null,
            });
          }
        }
      } catch (err) {
        console.error("[six-degrees-search-actors] TMDB fallback failed:", err.message);
      }
    }

    const results = [...seen.values()].slice(0, 20);
    console.log(`[six-degrees-search-actors] "${q}" -> ${results.length} results in ${Date.now() - started} ms`);
    res.json(results);
  } catch (err) {
    console.error("Error in /api/six-degrees/search-actors:", err);
    res.status(500).json({ error: "Failed to search actors" });
  }
});

// ---------- /api/six-degrees/search-films ----------
// Film-then-costar move model: the player names a film the CURRENT actor
// was in (this route), then picks a costar from that film's revealed
// deepened cast (film-cast, below). Sourced from the actor's own cached
// filmography (lib/actorCreditsCache.js) rather than a fresh TMDB search —
// already persistent, and scoping to just this actor's own credits is
// exactly the "did you know they were in this?" recall the game wants,
// not a general movie-title autocomplete.
const FILM_LIST_CAP = 25; // Easy mode's full-browse list — capped so a prolific actor doesn't dump 200 credits into one screen

router.get("/api/six-degrees/search-films", sixDegreesActionLimiter, async (req, res) => {
  try {
    const actorId = Number(req.query.actorId);
    const q = (req.query.query || "").trim().toLowerCase();
    // Empty query = Easy mode's "browse this actor's filmography" list,
    // not an autocomplete search — sorted by popularity so the most
    // recognizable credits surface first instead of alphabetically.
    const isBrowseAll = req.query.list === "true";
    if (!actorId) return res.json([]);
    if (!isBrowseAll && q.length < 2) return res.json([]);

    const credits = await getActorCredits(actorId, "movie");
    const voteFiltered = credits.filter((f) => (f.voteCount || 0) >= DEFAULT_TITLE_VOTE_FLOOR);
    let candidates;
    if (isBrowseAll) {
      candidates = voteFiltered.sort((a, b) => (b.popularity || 0) - (a.popularity || 0));
    } else {
      const exact = voteFiltered.filter((f) => f.title.toLowerCase().includes(q));
      if (exact.length > 0) {
        candidates = exact;
      } else {
        // Same "exact substring first, fuzzy fallback on zero hits" posture
        // as Movies/TV's own title search (lib/fuzzySearch.js) — a typo'd
        // film title from Hard mode ("Fowrest Gump") shouldn't dead-end the
        // player with an empty dropdown. This actor's own filmography is
        // already a small in-memory list (unlike Movies/TV's full catalog),
        // so no separate candidate cache is needed -- just normalize each
        // title on the fly before scoring.
        const withNormalized = voteFiltered.map((f) => ({ ...f, title_normalized: normalizeForSearch(f.title) }));
        candidates = fuzzyFallback(withNormalized, q, voteFiltered.length);
        console.log(`[six-degrees-search-films] fuzzy fallback for "${q}" (actor ${actorId}) matched ${candidates.length}`);
      }
    }
    // A real credit isn't enough on its own — the actor also has to be
    // grounded in THAT FILM's own deepened cast (same invariant the
    // resolver and film-cast route both enforce), or picking it here
    // would just get rejected as invalid the moment they select it.
    // Checked up front (capped to a reasonable candidate count) so the
    // list only ever offers connections that actually work.
    const checkCap = isBrowseAll ? 40 : 20;
    const groundedFlags = await Promise.all(
      candidates.slice(0, checkCap).map(async (f) => {
        const { cast } = await getMovieCast(f.id);
        return cast.some((c) => c.tmdbActorId === actorId);
      })
    );
    const grounded = candidates.slice(0, checkCap).filter((_, i) => groundedFlags[i]);

    const results = grounded
      .slice(0, isBrowseAll ? FILM_LIST_CAP : 10)
      .map((f) => ({ tmdbId: f.id, title: f.title, year: f.year }));

    res.json(results);
  } catch (err) {
    console.error("Error in /api/six-degrees/search-films:", err);
    res.status(500).json({ error: "Failed to search films" });
  }
});

// ---------- /api/six-degrees/film-cast ----------
// Reveals a picked film's deepened cast (minus the current actor) so the
// player can choose a costar to hop to next. Re-confirms actorId genuinely
// has this film in their own filmography AND is grounded in the film's
// own deepened cast list (same invariant lib/sixDegreesGraphResolver.js
// enforces at generation time) before revealing anything — defends
// against a tampered filmId that was never actually validated client-side.
router.get("/api/six-degrees/film-cast", sixDegreesActionLimiter, async (req, res) => {
  try {
    const actorId = Number(req.query.actorId);
    const filmId = Number(req.query.filmId);
    const anonId = req.query.anonId || null;
    const gameNumber = req.query.gameNumber ? Number(req.query.gameNumber) : null;
    if (!actorId || !filmId) return res.status(400).json({ error: "actorId and filmId are required" });

    // This is the real "guess" moment (naming a film the current actor was
    // in) -- the Six Degrees equivalent of Movies/TV's guess-submit log.
    // Logged for both outcomes below so invalid attempts (which count
    // against the Efficiency grade, see lib/sixDegreesGrading.js) show up
    // here too, not just successful links.
    const logLink = (valid, filmTitle) =>
      console.log("[six-degrees-link-submit]", { anonId, gameNumber, actorId, filmId, filmTitle: filmTitle || null, valid, time: new Date().toISOString() });

    const credits = await getActorCredits(actorId, "movie");
    const ownsCredit = credits.some((f) => f.id === filmId && (f.voteCount || 0) >= DEFAULT_TITLE_VOTE_FLOOR);
    if (!ownsCredit) {
      logLink(false, null);
      return res.status(400).json({ error: "This actor was not in that film" });
    }

    const { cast, title, posterUrl } = await getMovieCast(filmId);
    if (!cast.some((c) => c.tmdbActorId === actorId)) {
      logLink(false, title);
      return res.status(400).json({ error: "This actor was not in that film" });
    }

    logLink(true, title);
    const costars = cast
      .filter((c) => c.tmdbActorId !== actorId)
      .map((c) => ({ tmdbActorId: c.tmdbActorId, name: c.name, profileUrl: c.profileUrl || null }));
    res.json({ filmTitle: title, filmPosterUrl: posterUrl, cast: costars });
  } catch (err) {
    console.error("Error in /api/six-degrees/film-cast:", err);
    res.status(500).json({ error: "Failed to load film cast" });
  }
});

// ---------- /api/six-degrees/validate-link ----------
// Checks one claimed hop: does fromActorId and toActorId both appear in
// filmId's deepened Six-Degrees cast? Doesn't touch any player state —
// the client accumulates its own path locally and posts the whole thing
// to apply-result once it reaches the end actor.
router.post("/api/six-degrees/validate-link", sixDegreesActionLimiter, async (req, res) => {
  try {
    const { fromActorId, filmId, toActorId } = req.body || {};
    if (!fromActorId || !filmId || !toActorId) {
      return res.status(400).json({ error: "fromActorId, filmId, and toActorId are required" });
    }

    const { cast, title } = await getMovieCast(filmId);
    const fromEntry = cast.find((c) => c.tmdbActorId === fromActorId);
    const toEntry = cast.find((c) => c.tmdbActorId === toActorId);

    if (!fromEntry || !toEntry) {
      return res.json({ valid: false });
    }

    res.json({ valid: true, filmTitle: title, toActorName: toEntry.name });
  } catch (err) {
    console.error("Error in /api/six-degrees/validate-link:", err);
    res.status(500).json({ error: "Failed to validate link" });
  }
});

// ---------- /api/six-degrees/hint ----------
router.post("/api/six-degrees/hint", sixDegreesActionLimiter, async (req, res) => {
  try {
    const { gameNumber, currentActorId } = req.body || {};
    if (!gameNumber || !currentActorId) {
      return res.status(400).json({ error: "gameNumber and currentActorId are required" });
    }

    const puzzle = await getPuzzleByGameNumber(gameNumber);
    if (!puzzle) return res.status(404).json({ error: "Puzzle not found" });

    if (currentActorId === puzzle.end_tmdb_actor_id) {
      return res.status(400).json({ error: "Already at the end actor" });
    }

    // O(1) fast path: if the player's current actor is still on the
    // precomputed canonical path, the next hop is just the next two
    // entries in that array — no live search needed.
    const canonicalPath = puzzle.canonical_path || [];
    const idx = canonicalPath.findIndex((n) => n.type === "actor" && n.tmdbId === currentActorId);
    let film, nextActor;
    if (idx !== -1 && idx + 2 < canonicalPath.length) {
      film = canonicalPath[idx + 1];
      nextActor = canonicalPath[idx + 2];
    } else {
      // Off-canonical: no hard hop budget to respect anymore (no-loss
      // model), so give the bounded search a generous cap — it only needs
      // to find SOME real next hop, not the shortest one.
      const hop = await findNextHopTowardTarget({
        currentActorId,
        targetActorId: puzzle.end_tmdb_actor_id,
        targetActorName: puzzle.end_actor_name,
        remainingHops: 6,
      });
      if (!hop) return res.status(404).json({ error: "No hint available from this actor" });
      [film, nextActor] = hop;
    }

    // Enrich with photos (map waypoints show pictures, not just text) --
    // getMovieCast is cache-first, so this is cheap in the common case.
    const { cast, posterUrl } = await getMovieCast(film.tmdbId);
    const actorProfileUrl = cast.find((c) => c.tmdbActorId === nextActor.tmdbId)?.profileUrl || null;
    res.json({
      film: { tmdbId: film.tmdbId, name: film.name, posterUrl },
      actor: { tmdbId: nextActor.tmdbId, name: nextActor.name, profileUrl: actorProfileUrl },
    });
  } catch (err) {
    console.error("Error in /api/six-degrees/hint:", err);
    res.status(500).json({ error: "Failed to get hint" });
  }
});

// Re-validates a full submitted path server-side before it's ever trusted
// for grading/stats — see the file-level security note. Returns null on
// success, or a string reason on failure.
async function validateSubmittedPath(puzzle, path) {
  if (!Array.isArray(path) || path.length < 3 || path.length % 2 === 0) {
    return "path must alternate actor/film/actor/.../actor with an odd length";
  }
  if (path[0].type !== "actor" || path[0].tmdbId !== puzzle.start_tmdb_actor_id) {
    return "path must start at the puzzle's start actor";
  }
  const last = path[path.length - 1];
  if (last.type !== "actor" || last.tmdbId !== puzzle.end_tmdb_actor_id) {
    return "path must end at the puzzle's end actor";
  }
  for (let i = 0; i < path.length; i++) {
    const expectedType = i % 2 === 0 ? "actor" : "film";
    if (path[i].type !== expectedType) return `path node ${i} has unexpected type`;
  }

  for (let i = 0; i + 2 < path.length; i += 2) {
    const fromActor = path[i];
    const film = path[i + 1];
    const toActor = path[i + 2];
    const { cast } = await getMovieCast(film.tmdbId);
    const hasFrom = cast.some((c) => c.tmdbActorId === fromActor.tmdbId);
    const hasTo = cast.some((c) => c.tmdbActorId === toActor.tmdbId);
    if (!hasFrom || !hasTo) return `link ${i / 2 + 1} is not a valid connection`;
  }

  return null;
}

// ---------- /api/six-degrees/apply-result ----------
// No hard double-count guard anymore -- players can restart the same
// puzzle to chase a better score (see the frontend's "Start over" gate,
// which only offers a restart below max Efficiency). Every completed
// attempt gets its own row in six_degrees_player_attempts (the durable
// history the Path view browses); six_degrees_player_games stays a
// single row per (anon_id, game_number) holding whichever attempt scored
// highest -- that's the one used for device-sync/existingResult and the
// one stats/streaks are ever computed from. total_games/streak only ever
// move on a player's FIRST completion of a given puzzle -- a restart-for-
// a-better-score is never a second "day played."
router.post("/api/six-degrees/apply-result", async (req, res) => {
  try {
    const { anonId, gameNumber, path, invalidAttempts, hintsUsed } = req.body || {};
    if (!anonId || !gameNumber || !Array.isArray(path)) {
      return res.status(400).json({ error: "anonId, gameNumber, and path are required" });
    }

    const puzzle = await getPuzzleByGameNumber(gameNumber);
    if (!puzzle) return res.status(404).json({ error: "Puzzle not found" });

    const invalidAttemptsCount = Number.isFinite(invalidAttempts) ? invalidAttempts : 0;
    const hintsUsedCount = Number.isFinite(hintsUsed) ? hintsUsed : 0;

    const validationError = await validateSubmittedPath(puzzle, path);
    if (validationError) {
      console.warn("[six-degrees-apply-result] rejected invalid path", { anonId, gameNumber, validationError });
      return res.status(400).json({ error: validationError });
    }

    const { data: priorAttempts, error: priorAttemptsError } = await supabase
      .from("six_degrees_player_attempts")
      .select("attempt_number, efficiency_score")
      .eq("anon_id", anonId)
      .eq("game_number", gameNumber)
      .order("attempt_number", { ascending: false });

    if (priorAttemptsError) {
      console.error("Supabase six_degrees_player_attempts fetch error:", priorAttemptsError);
      return res.status(500).json({ error: "Failed to fetch attempt history" });
    }

    const attemptNumber = (priorAttempts?.[0]?.attempt_number || 0) + 1;
    const isFirstCompletion = attemptNumber === 1;
    const priorBestEfficiency = (priorAttempts || []).reduce((max, a) => Math.max(max, a.efficiency_score || 0), 0);

    const grading = await gradeCompletedPath({
      gameNumber,
      path,
      shortestDegrees: puzzle.shortest_degrees,
      canonicalMeanPopularity: puzzle.canonical_mean_popularity,
      invalidAttempts: invalidAttemptsCount,
      hintsUsed: hintsUsedCount,
    });

    // Bonus, opportunistic stat -- "you beat X% of today's players." Only
    // meaningful once enough of today's puzzle has been played; population
    // percentiles have a hard cold-start problem on a DAILY puzzle (every
    // day resets to 0 submissions), so this is additive on top of the
    // obvious-path-relative grade above, never a replacement for it.
    // Computed before this attempt's own row is written below, so the
    // persisted `grading` blob is the exact final scorecard a returning
    // player will see -- rarity/percentile naturally drift as more people
    // submit, so this is a snapshot at completion time, not a live
    // re-derivation.
    let populationPercentile = null;
    const { data: allEfficiencies } = await supabase
      .from("six_degrees_player_games")
      .select("efficiency_score")
      .eq("game_number", gameNumber)
      .not("efficiency_score", "is", null);
    const scores = (allEfficiencies || []).map((r) => r.efficiency_score);
    if (scores.length >= MIN_SUBMISSIONS_FOR_PERCENT) {
      const beaten = scores.filter((s) => s < grading.efficiency.score).length;
      populationPercentile = Math.round((beaten / scores.length) * 100);
    }
    grading.populationPercentile = populationPercentile;
    grading.populationSampleSize = scores.length;

    // path alternates actor,film,actor,film,...,actor -- break it into
    // individual actor-film-actor links (e.g. "Emily Blunt — The Fall Guy —
    // Ryan Gosling") so real completed paths are actually readable in logs,
    // not just the aggregate score. `pathSummary` is the same information
    // as one string, for a quick eyeball scan.
    const links = [];
    for (let i = 0; i + 2 < path.length; i += 2) {
      links.push(`${path[i].name} — ${path[i + 1].name} — ${path[i + 2].name}`);
    }

    console.log("[six-degrees-apply-result]", {
      anonId,
      gameNumber,
      attemptNumber,
      degreesUsed: grading.degreesUsed,
      efficiencyScore: grading.efficiency.score,
      obscurityScore: grading.obscurity.score,
      combinedScore: grading.combinedScore,
      rarityPercent: grading.rarity.percent,
      invalidAttempts: invalidAttemptsCount,
      hintsUsed: hintsUsedCount,
      links,
      pathSummary: path.map((n) => n.name).join(" — "),
    });

    const { error: attemptError } = await supabase.from("six_degrees_player_attempts").insert({
      anon_id: anonId,
      game_number: gameNumber,
      attempt_number: attemptNumber,
      path,
      grading,
      degrees_used: grading.degreesUsed,
      efficiency_score: grading.efficiency.score,
    });
    if (attemptError) console.error("[six_degrees_player_attempts insert error]", attemptError);

    const isNewBest = isFirstCompletion || grading.efficiency.score > priorBestEfficiency;

    let stats;
    if (isFirstCompletion) {
      const { data: current, error } = await supabase
        .from("six_degrees_player_stats")
        .select("*")
        .eq("anon_id", anonId)
        .maybeSingle();
      if (error) {
        console.error("Supabase six_degrees_player_stats fetch error:", error);
        return res.status(500).json({ error: "Failed to fetch stats" });
      }

      const base = current || { anon_id: anonId, ...DEFAULT_STATS };
      const lastGame = base.last_game_number;
      const skippedDay = lastGame !== null && lastGame !== undefined && (gameNumber - lastGame) > 1;

      const next = { ...base };
      next.total_games = (base.total_games || 0) + 1;
      // Every completed game is definitionally a "win" now (no-loss model) --
      // current_streak becomes a "played today" streak, Duolingo-style.
      next.current_streak = skippedDay ? 1 : (base.current_streak || 0) + 1;
      next.best_streak = Math.max(base.best_streak || 0, next.current_streak);
      next.best_efficiency_score = Math.max(base.best_efficiency_score || 0, grading.efficiency.score);
      next.last_game_number = gameNumber;
      next.updated_at = new Date().toISOString();

      const { data: upserted, error: upsertError } = await supabase
        .from("six_degrees_player_stats")
        .upsert(next, { onConflict: "anon_id" })
        .select()
        .single();

      if (upsertError) {
        console.error("Supabase six_degrees_player_stats upsert error:", upsertError);
        return res.status(500).json({ error: "Failed to update stats" });
      }
      stats = upserted;
    } else if (isNewBest) {
      // A restart that beat the previous best -- total_games/streak don't
      // move (this isn't a new "day played"), just raise
      // best_efficiency_score if this is now the player's all-time best
      // for this puzzle.
      const { data: current, error } = await supabase
        .from("six_degrees_player_stats")
        .select("*")
        .eq("anon_id", anonId)
        .maybeSingle();
      if (error) {
        console.error("Supabase six_degrees_player_stats fetch error:", error);
        return res.status(500).json({ error: "Failed to fetch stats" });
      }

      const base = current || { anon_id: anonId, ...DEFAULT_STATS };
      const next = {
        ...base,
        best_efficiency_score: Math.max(base.best_efficiency_score || 0, grading.efficiency.score),
        updated_at: new Date().toISOString(),
      };

      const { data: upserted, error: upsertError } = await supabase
        .from("six_degrees_player_stats")
        .upsert(next, { onConflict: "anon_id" })
        .select()
        .single();

      if (upsertError) {
        console.error("Supabase six_degrees_player_stats upsert error:", upsertError);
        return res.status(500).json({ error: "Failed to update stats" });
      }
      stats = upserted;
    } else {
      const { data: current } = await supabase.from("six_degrees_player_stats").select("*").eq("anon_id", anonId).maybeSingle();
      stats = current || { anon_id: anonId, ...DEFAULT_STATS };
    }

    if (isNewBest) {
      const { error: gameError } = await supabase.from("six_degrees_player_games").upsert(
        {
          anon_id: anonId,
          game_number: gameNumber,
          degrees_used: grading.degreesUsed,
          hints_used: hintsUsedCount,
          invalid_attempts: invalidAttemptsCount,
          path,
          path_hash: grading.pathHash,
          obscurity_score: grading.obscurity.score,
          efficiency_score: grading.efficiency.score,
          grading,
        },
        { onConflict: "anon_id,game_number" }
      );

      if (gameError) console.error("[six_degrees_player_games upsert error]", gameError);
    }

    res.json({ stats, grading, attemptNumber, isNewBest });
  } catch (err) {
    console.error("Error in /api/six-degrees/apply-result:", err);
    res.status(500).json({ error: "Failed to apply result" });
  }
});

// ---------- /api/six-degrees/attempts ----------
// Every completed attempt at today's (or an archive day's) puzzle, for
// the Path history view -- lets a player who restarted for a better
// score browse back through earlier tries, not just see the current one.
router.get("/api/six-degrees/attempts", async (req, res) => {
  try {
    const anonId = (req.query.anonId || "").trim();
    const gameNumber = Number(req.query.gameNumber);
    if (!anonId || !gameNumber) return res.status(400).json({ error: "anonId and gameNumber are required" });

    const { data, error } = await supabase
      .from("six_degrees_player_attempts")
      .select("attempt_number, path, grading, degrees_used, efficiency_score, created_at")
      .eq("anon_id", anonId)
      .eq("game_number", gameNumber)
      .order("attempt_number", { ascending: true });

    if (error) {
      console.error("Supabase six_degrees_player_attempts fetch error:", error);
      return res.status(500).json({ error: "Failed to load attempts" });
    }

    const bestEfficiency = Math.max(0, ...(data || []).map((a) => a.efficiency_score || 0));
    res.json({
      attempts: (data || []).map((a) => ({
        attemptNumber: a.attempt_number,
        path: a.path,
        grading: a.grading,
        degreesUsed: a.degrees_used,
        efficiencyScore: a.efficiency_score,
        createdAt: a.created_at,
        isBest: a.efficiency_score === bestEfficiency,
      })),
    });
  } catch (err) {
    console.error("Error in /api/six-degrees/attempts:", err);
    res.status(500).json({ error: "Failed to load attempts" });
  }
});

// ---------- /api/six-degrees/stats ----------
router.get("/api/six-degrees/stats", async (req, res) => {
  try {
    const anonId = (req.query.anonId || "").trim();
    if (!anonId) return res.status(400).json({ error: "anonId is required" });

    const { data: playerFlags } = await supabase
      .from("player_stats")
      .select("premium, archive_access, hard_mode_access")
      .eq("anon_id", anonId)
      .maybeSingle();

    const { data: archivePlay } = await supabase
      .from("six_degrees_archived_player_games")
      .select("anon_id")
      .eq("anon_id", anonId)
      .limit(1)
      .maybeSingle();
    const hasPlayedArchive = !!archivePlay;

    const { data, error } = await supabase
      .from("six_degrees_player_stats")
      .select("*")
      .eq("anon_id", anonId)
      .maybeSingle();

    if (error) {
      console.error("Supabase six_degrees_player_stats fetch error:", error);
      return res.status(500).json({ error: "Failed to fetch stats" });
    }

    // Averaged across every puzzle's OFFICIAL (best-attempt) row for this
    // player -- one row per game_number regardless of how many times they
    // restarted any individual puzzle, so a lot of restarts on one puzzle
    // doesn't skew the average toward that single day.
    const { data: officialGames } = await supabase
      .from("six_degrees_player_games")
      .select("efficiency_score, obscurity_score")
      .eq("anon_id", anonId);
    const avg = (key) => {
      const values = (officialGames || []).map((g) => g[key]).filter((v) => v != null);
      return values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : null;
    };
    const avgEfficiencyScore = avg("efficiency_score");
    const avgObscurityScore = avg("obscurity_score");

    if (!data) {
      return res.json({
        stats: {
          anon_id: anonId,
          ...DEFAULT_STATS,
          avg_efficiency_score: avgEfficiencyScore,
          avg_obscurity_score: avgObscurityScore,
          is_initialized: false,
          premium: playerFlags?.premium ?? false,
          archive_access: playerFlags?.archive_access ?? false,
          hard_mode_access: playerFlags?.hard_mode_access ?? false,
          has_played_archive: hasPlayedArchive,
        },
      });
    }

    let currentStreak = data.current_streak || 0;
    if (currentStreak > 0 && data.last_game_number !== null) {
      const todayStr = formatInTimeZone(new Date(), "UTC", "yyyy-MM-dd");
      const { data: todayPuzzle } = await supabase
        .from("six_degrees_puzzles")
        .select("game_number")
        .eq("puzzle_date", todayStr)
        .maybeSingle();
      if (todayPuzzle && (todayPuzzle.game_number - data.last_game_number) > 1) {
        currentStreak = 0;
      }
    }

    res.json({
      stats: {
        ...data,
        current_streak: currentStreak,
        avg_efficiency_score: avgEfficiencyScore,
        avg_obscurity_score: avgObscurityScore,
        is_initialized: true,
        premium: playerFlags?.premium ?? false,
        archive_access: playerFlags?.archive_access ?? false,
        hard_mode_access: playerFlags?.hard_mode_access ?? false,
        has_played_archive: hasPlayedArchive,
      },
    });
  } catch (err) {
    console.error("Error in /api/six-degrees/stats:", err);
    res.status(500).json({ error: "Failed to load stats" });
  }
});

// ---------- /api/six-degrees/archive ----------
router.get("/api/six-degrees/archive", async (req, res) => {
  try {
    const archive = await sixDegreesArchiveCache.get();
    res.json(archive);
  } catch (err) {
    console.error("Error in /api/six-degrees/archive:", err);
    res.status(500).json({ error: "Failed to load archive" });
  }
});

// ---------- /api/six-degrees/archive/record ----------
router.post("/api/six-degrees/archive/record", async (req, res) => {
  try {
    const { anonId, gameNumber, puzzleDate, degreesUsed, hintsUsed, invalidAttempts, efficiencyScore } = req.body || {};
    if (!anonId || !gameNumber) {
      return res.status(400).json({ error: "Missing or invalid required fields" });
    }

    const ent = await getEntitlements(anonId);

    const { error } = await supabase.from("six_degrees_archived_player_games").insert({
      anon_id: anonId,
      game_number: gameNumber,
      puzzle_date: puzzleDate,
      degrees_used: degreesUsed ?? 0,
      hints_used: Number.isFinite(hintsUsed) ? hintsUsed : 0,
      invalid_attempts: Number.isFinite(invalidAttempts) ? invalidAttempts : 0,
      efficiency_score: efficiencyScore ?? null,
      premium: ent.premium,
    });

    if (error) {
      console.error("Error recording six degrees archive game:", error);
      return res.status(500).json({ error: "Failed to record" });
    }

    res.status(201).json({ ok: true });
  } catch (err) {
    console.error("Error in /api/six-degrees/archive/record:", err);
    res.status(500).json({ error: "Unexpected error" });
  }
});

// ---------- /api/six-degrees/interest ----------
// Pre-launch teaser: the hub tile is blurred/gated for most players, who
// see a description instead of the real game and can register interest.
// One vote per anon_id (DB unique constraint enforces it) -- a real
// yes/no, and editable: voting again just overwrites the prior value.
//
// The running total/target are deliberately withheld from every response
// unless `admin` is set -- voters should never be able to see the count or
// gauge how close it is to launching, even by inspecting the network
// response. `admin` reuses the same client-side unlock trust level as the
// game-access backdoor (?unlock=sixdegrees); it's not real auth, just
// enough to keep the tally out of the public response body.
const INTEREST_VOTE_TARGET = 400;

router.get("/api/six-degrees/interest", async (req, res) => {
  try {
    const anonId = (req.query.anonId || "").trim();
    const isAdmin = req.query.admin === "1";

    let hasVoted = false;
    let vote = null;
    if (anonId) {
      const { data } = await supabase
        .from("six_degrees_interest_votes")
        .select("vote")
        .eq("anon_id", anonId)
        .maybeSingle();
      hasVoted = !!data;
      vote = data?.vote || null;
    }

    const payload = { hasVoted, vote };
    if (isAdmin) {
      const { count, error } = await supabase
        .from("six_degrees_interest_votes")
        .select("id", { count: "exact", head: true });
      if (error) throw error;
      const { count: yesCount, error: yesError } = await supabase
        .from("six_degrees_interest_votes")
        .select("id", { count: "exact", head: true })
        .eq("vote", "yes");
      if (yesError) throw yesError;
      payload.totalVotes = count || 0;
      payload.yesVotes = yesCount || 0;
      payload.target = INTEREST_VOTE_TARGET;
    }

    res.json(payload);
  } catch (err) {
    console.error("Error in GET /api/six-degrees/interest:", err);
    res.status(500).json({ error: "Failed to load interest" });
  }
});

router.post("/api/six-degrees/interest", async (req, res) => {
  try {
    const anonId = (req.body?.anonId || "").trim();
    const isAdmin = req.body?.admin === true;
    const vote = req.body?.vote === "no" ? "no" : "yes";
    if (!anonId) return res.status(400).json({ error: "anonId is required" });

    // A real upsert now (not ignore-duplicates) -- voting again from the
    // same anon_id overwrites the previous value, so changing your mind
    // just works.
    const { error: upsertError } = await supabase
      .from("six_degrees_interest_votes")
      .upsert(
        { anon_id: anonId, vote, updated_at: new Date().toISOString() },
        { onConflict: "anon_id" }
      );
    if (upsertError) throw upsertError;

    const payload = { hasVoted: true, vote };
    if (isAdmin) {
      const { count, error: countError } = await supabase
        .from("six_degrees_interest_votes")
        .select("id", { count: "exact", head: true });
      if (countError) throw countError;
      const { count: yesCount, error: yesError } = await supabase
        .from("six_degrees_interest_votes")
        .select("id", { count: "exact", head: true })
        .eq("vote", "yes");
      if (yesError) throw yesError;
      payload.totalVotes = count || 0;
      payload.yesVotes = yesCount || 0;
      payload.target = INTEREST_VOTE_TARGET;
    }

    res.status(201).json(payload);
  } catch (err) {
    console.error("Error in POST /api/six-degrees/interest:", err);
    res.status(500).json({ error: "Failed to record vote" });
  }
});

module.exports = router;
