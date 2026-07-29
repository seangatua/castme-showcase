// routes/puzzle.js — the movies puzzle group: daily/archive/welcome puzzle
// fetch, title search (with fuzzy fallback), and the guess-count percentile.
const express = require("express");
const { formatInTimeZone } = require("date-fns-tz");
const supabase = require("../lib/supabaseClient");
const { isWithinFreeWindow, zonedTodayYYYYMMDD, addZonedDays } = require("../lib/dateUtils");
const { getEntitlements } = require("../lib/entitlements");
const { normalizeForSearch, fuzzyFallback } = require("../lib/fuzzySearch");
const { getMovieCandidates } = require("../lib/movieCandidatesCache");
const { searchLimiter } = require("../lib/rateLimiters");
const { makeKeyedCache } = require("../lib/ttlCache");

const router = express.Router();

// WELCOME_PUZZLE_GAME_NUMBER is Pulp Fiction 1994 (#1268) — high popularity
// (35.4) and an unmistakable, broadly recognized ensemble cast (Travolta,
// Thurman, Jackson, Willis), an easy first puzzle. First-time players
// currently get whatever today's puzzle happens to be, no matter how
// obscure, as their entire first impression; 81.6% of players who lose
// their first game never return. This gives brand-new anon_ids a
// guaranteed-good first puzzle instead, separate from the daily rotation
// everyone else plays. Previously Spider-Man 2002 (#2) — changed to avoid
// franchise overlap with daily puzzles that happen to also be superhero
// movies (e.g. Spider-Man: Homecoming). Unlike the old pick, this one has
// no real play history yet (it's not scheduled until 2029) — a popularity
// bet, not one validated by an actual win rate.
const WELCOME_PUZZLE_GAME_NUMBER = 1268;

// Caches only the puzzle-metadata + cast DB fetches, keyed by
// isWelcome ? "welcome" : targetDate — identical for every caller on a
// given date. The archive-gate entitlement check and response assembly
// stay outside the cache, evaluated fresh per request, since that's what
// actually enforces the Premium paywall.
const puzzleDataCache = makeKeyedCache({
  ttlMs: 5 * 60_000,
  fetch: async (key) => {
    let puzzleQuery = supabase
      .from("puzzles")
      .select(
        `
        id,
        game_number,
        puzzle_date,
        movie_id,
        movies (
          id,
          title,
          year,
          poster_url
        )
      `
      )
      .limit(1);

    puzzleQuery = key === "welcome"
      ? puzzleQuery.eq("game_number", WELCOME_PUZZLE_GAME_NUMBER)
      : puzzleQuery.eq("puzzle_date", key);

    const { data: puzzleData, error: puzzleError } = await puzzleQuery.single();
    if (puzzleError) throw puzzleError;
    if (!puzzleData) return null;

    const { data: castData, error: castError } = await supabase
      .from("movie_cast")
      .select(
        `
        actor_name,
        character_name,
        order_index,
        profile_url
      `
      )
      .eq("movie_id", puzzleData.movie_id)
      .order("order_index", { ascending: true });

    if (castError) throw castError;

    const actors = (castData || []).map((c) => ({
      name: c.actor_name,
      characterName: c.character_name,
      orderIndex: c.order_index,
      profileUrl: c.profile_url,
    }));

    return { puzzleData, actors };
  },
});

// ---------- /api/puzzle ----------
router.get("/api/puzzle", async (req, res) => {
  try {
    const dayParam = req.query.day || "today";
    const tzRaw = (req.query.tz || "").trim();
    const resolvedTz = tzRaw || "UTC";
    const isWelcome = dayParam === "welcome";
    const anonId = (req.query.anonId || "").trim();
    const todayStr = tzRaw ? zonedTodayYYYYMMDD(resolvedTz) : formatInTimeZone(new Date(), "UTC", "yyyy-MM-dd");

    let targetDate;
    if (dayParam === "yesterday") {
      targetDate = addZonedDays(todayStr, resolvedTz, -1);
    } else if (dayParam === "today" || isWelcome) {
      targetDate = todayStr;
    } else {
      // Treat as a literal YYYY-MM-DD date string from archive
      targetDate = dayParam.slice(0, 10);
    }

    // Explicit-date requests for a puzzle that hasn't happened yet would be
    // a direct spoiler (guess tomorrow's date, get tomorrow's answer today).
    // "today"/"welcome"/"yesterday" can never resolve past todayStr, so this
    // only ever blocks someone requesting a literal future date string.
    if (targetDate > todayStr) {
      return res.status(404).json({ error: `Puzzle not found for date ${targetDate}` });
    }

    let puzzleData, actors;
    try {
      const cacheKey = isWelcome ? "welcome" : targetDate;
      const cached = await puzzleDataCache.get(cacheKey);
      if (!cached) {
        console.warn("[puzzle-request] no puzzle found for date", { targetDate, resolvedTz });
        return res
          .status(404)
          .json({ error: `Puzzle not found for date ${targetDate}`, resolvedTz, targetDate });
      }
      ({ puzzleData, actors } = cached);
    } catch (err) {
      console.error("Supabase puzzle error:", err);
      return res.status(500).json({ error: "Failed to load puzzle" });
    }

    const isArchive = !isWelcome && dayParam !== "today";

    // ---- ARCHIVE GATE: non-recent archive requires entitlement (welcome puzzle is exempt) ----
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

    if (isWelcome) {
      console.log(`[welcome-puzzle-served][movie] anonId=${anonId || "—"} gameNumber=${puzzleData.game_number} at=${new Date().toISOString()}`);
    }

    // source=admin-dashboard: the analytics page's own "today's puzzle
    // numbers" preview hits this same player-facing route on every load —
    // exclude it so it doesn't show up as player-request telemetry.
    if (req.query.source !== "admin-dashboard") {
      console.log(`[puzzle-request]${isArchive ? "[ARCHIVE]" : ""}[movie]`, {
        gameType: "movie",
        day: dayParam,
        tzRaw,
        resolvedTz,
        nowUtc: new Date().toISOString(),
        targetDate,
        gameNumber: puzzleData.game_number,
      });
    }

    // Device-sync support: has this anon_id already finished today's puzzle
    // (e.g. on another device, before redeeming a sync code on this one)?
    // Only checked for day=today — this is specifically "did this identity
    // already finish today's puzzle", not meaningful for archive/welcome.
    // Computed per-request, outside puzzleDataCache, since it's personalized
    // by anon_id — same rule as the entitlement check above.
    let existingResult = null;
    if (dayParam === "today" && anonId) {
      const { data: existing } = await supabase
        .from("player_games")
        .select("result, attempts, is_hard_mode")
        .eq("anon_id", anonId)
        .eq("game_number", puzzleData.game_number)
        .maybeSingle();
      if (existing) {
        existingResult = {
          status: existing.result === "win" ? "won" : "lost",
          attempts: existing.attempts,
          isHardMode: !!existing.is_hard_mode,
        };
      }
    }

    res.json({
      gameNumber: puzzleData.game_number,
      date: puzzleData.puzzle_date,
      targetDate,
      resolvedTz,
      isWelcome,
      movie: {
        id: puzzleData.movies.id,
        title: puzzleData.movies.title,
        year: puzzleData.movies.year,
        posterUrl: puzzleData.movies.poster_url,
      },
      actors,
      existingResult,
    });
  } catch (err) {
    console.error("Error in /api/puzzle:", err);
    res.status(500).json({ error: "Failed to load puzzle" });
  }
});

// ---------- /api/search-movies ----------
router.get("/api/search-movies", searchLimiter, async (req, res) => {
  const started = Date.now();

  try {
    const q = (req.query.query || "").trim();
    if (!q) {
      console.log(`[search-movies] empty query in ${Date.now() - started} ms`);
      return res.json([]);
    }

    if (q.length < 2) {
      console.log(
        `[search-movies] short query "${q}" (<2 chars) in ${Date.now() - started} ms`
      );
      return res.json([]);
    }

    const { data, error } = await supabase
      .from("movies")
      .select("id, title, year")
      .ilike("title_normalized", `%${normalizeForSearch(q)}%`)
      .order("title", { ascending: true })
      .limit(20);

    const duration = Date.now() - started;

    if (error) {
      console.error(
        `[search-movies] ERROR for "${q}" after ${duration} ms:`,
        error
      );
      return res.status(500).json({ error: "Failed to search movies" });
    }

    if (!data || data.length === 0) {
      console.log(`[search-zero] "${q}" → 0 results in ${duration} ms`);

      const fuzzyStarted = Date.now();
      const candidates = await getMovieCandidates();
      const fuzzyResults = fuzzyFallback(candidates, q, 20);
      console.log(
        `[search-movies] fuzzy fallback for "${q}" took ${Date.now() - fuzzyStarted} ms, matched ${fuzzyResults.length}`
      );

      return res.json(
        fuzzyResults.map((m) => ({
          id: m.id,
          title: m.title,
          year: m.year,
        }))
      );
    }

    console.log(
      `[search-movies] "${q}" → ${data.length} results in ${duration} ms`
    );

    return res.json(
      data.map((m) => ({
        id: m.id,
        title: m.title,
        year: m.year,
      }))
    );
  } catch (err) {
    console.error(
      `[search-movies] exception after ${Date.now() - started} ms:`,
      err
    );
    return res.status(500).json({ error: "Failed to search movies" });
  }
});

// ---------- /api/puzzle/:gameNumber/percentile ----------
router.get("/api/puzzle/:gameNumber/percentile", async (req, res) => {
  try {
    const gameNumber = parseInt(req.params.gameNumber);
    const userAttempts = parseInt(req.query.attempts);
    const userResult = req.query.result; // "won" or "lost"

    if (!gameNumber || isNaN(userAttempts)) {
      return res.status(400).json({ error: "Invalid params" });
    }

    const { data, error } = await supabase
      .from("player_games")
      .select("attempts, result")
      .eq("game_number", gameNumber);

    if (error) return res.status(500).json({ error: "DB error" });

    const total = data.length;
    if (total < 5) return res.json({ percentile: null, total }); // not enough data

    // Count players who did worse (lost, or won with more attempts)
    const worse = data.filter(p => {
      if (p.result === "loss") return userResult === "won"; // user won, they lost
      if (userResult === "lost") return false; // user lost, no one did worse by guesses
      return p.attempts > userAttempts; // both won, they used more guesses
    }).length;

    const percentile = Math.round((worse / total) * 100);
    return res.json({ percentile, total });
  } catch (err) {
    console.error("Error in /api/puzzle/:gameNumber/percentile:", err);
    res.status(500).json({ error: "Failed" });
  }
});

module.exports = router;
