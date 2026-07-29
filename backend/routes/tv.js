// routes/tv.js — the TV puzzle group: daily/archive/welcome puzzle fetch,
// title search (with fuzzy fallback), and the archive list.
const express = require("express");
const { formatInTimeZone } = require("date-fns-tz");
const supabase = require("../lib/supabaseClient");
const { isWithinFreeWindow, zonedTodayYYYYMMDD, addZonedDays } = require("../lib/dateUtils");
const { getEntitlements } = require("../lib/entitlements");
const { normalizeForSearch, fuzzyFallback } = require("../lib/fuzzySearch");
const { getTvCandidates } = require("../lib/tvCandidatesCache");
const { searchLimiter } = require("../lib/rateLimiters");
const { makeCache, makeKeyedCache } = require("../lib/ttlCache");

const router = express.Router();

// Identical for every caller (no anonId/entitlement branching) — safe to
// cache the whole mapped list. See routes/archive.js for the same pattern.
const tvArchiveCache = makeCache({
  ttlMs: 5 * 60_000,
  fetch: async () => {
    const { data, error } = await supabase
      .from("tv_puzzles")
      .select(`
        game_number,
        puzzle_date,
        tv_shows (
          title
        )
      `)
      .lte("puzzle_date", new Date().toISOString().slice(0, 10))
      .order("puzzle_date", { ascending: false });

    if (error) throw error;

    return (data || []).map((p) => ({
      gameNumber: p.game_number,
      date: p.puzzle_date,
      show: { title: p.tv_shows?.title || "" },
    }));
  },
});

// WELCOME_PUZZLE_GAME_NUMBER_TV is SpongeBob SquarePants (#105) — 79% real
// win rate across 29 plays. Same rationale as the movie welcome puzzle —
// a guaranteed-good first impression for brand-new anon_ids.
const WELCOME_PUZZLE_GAME_NUMBER_TV = 105;

// Caches only the puzzle-metadata + cast DB fetches, keyed by
// isWelcome ? "welcome" : targetDate. See routes/puzzle.js's identical
// pattern for the rationale (entitlement gate stays outside the cache).
const tvPuzzleDataCache = makeKeyedCache({
  ttlMs: 5 * 60_000,
  fetch: async (key) => {
    let puzzleQuery = supabase
      .from("tv_puzzles")
      .select(`
        id,
        game_number,
        puzzle_date,
        show_id,
        tv_shows (
          id,
          title,
          year,
          poster_url,
          number_of_seasons,
          number_of_episodes
        )
      `)
      .limit(1);

    puzzleQuery = key === "welcome"
      ? puzzleQuery.eq("game_number", WELCOME_PUZZLE_GAME_NUMBER_TV)
      : puzzleQuery.eq("puzzle_date", key);

    const { data: puzzleData, error: puzzleError } = await puzzleQuery.single();
    // A genuine Supabase error isn't cached (self-heals on the next
    // request); "no puzzle for this date" is the one falsy result that's
    // safe to cache as-is, matching the original route's 404 behavior.
    if (puzzleError) throw puzzleError;
    if (!puzzleData) return null;

    const { data: castData, error: castError } = await supabase
      .from("tv_show_cast")
      .select("actor_name, character_name, order_index, profile_url")
      .eq("show_id", puzzleData.show_id)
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

router.get("/api/tv/puzzle", async (req, res) => {
  try {
    const dayParam = req.query.day || "today";
    const tzRaw = (req.query.tz || "").trim();
    const resolvedTz = tzRaw || "UTC";
    const isWelcome = dayParam === "welcome";
    const anonId = (req.query.anonId || "").trim();
    const todayStr = tzRaw ? zonedTodayYYYYMMDD(resolvedTz) : formatInTimeZone(new Date(), "UTC", "yyyy-MM-dd");

    let targetDate;
    if (dayParam === "today" || isWelcome) {
      targetDate = todayStr;
    } else {
      targetDate = dayParam.slice(0, 10);
    }

    // See /api/puzzle's identical guard for the rationale.
    if (targetDate > todayStr) {
      return res.status(404).json({ error: `TV puzzle not found for date ${targetDate}` });
    }

    let puzzleData, actors;
    try {
      const cacheKey = isWelcome ? "welcome" : targetDate;
      const cached = await tvPuzzleDataCache.get(cacheKey);
      if (!cached) {
        return res.status(404).json({ error: `TV puzzle not found for date ${targetDate}` });
      }
      ({ puzzleData, actors } = cached);
    } catch {
      return res.status(404).json({ error: `TV puzzle not found for date ${targetDate}` });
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
      console.log(`[welcome-puzzle-served][tv] anonId=${anonId || "—"} gameNumber=${puzzleData.game_number} at=${new Date().toISOString()}`);
    }

    // source=admin-dashboard: the analytics page's own "today's puzzle
    // numbers" preview hits this same player-facing route on every load —
    // exclude it so it doesn't show up as player-request telemetry.
    if (req.query.source !== "admin-dashboard") {
      console.log(`[puzzle-request]${isArchive ? "[ARCHIVE]" : ""}[tv]`, {
        gameType: "tv",
        day: dayParam,
        tzRaw,
        resolvedTz,
        nowUtc: new Date().toISOString(),
        targetDate,
        gameNumber: puzzleData.game_number,
      });
    }

    // Device-sync support: see /api/puzzle's identical block for rationale.
    let existingResult = null;
    if (dayParam === "today" && anonId) {
      const { data: existing } = await supabase
        .from("tv_player_games")
        .select("result, attempts")
        .eq("anon_id", anonId)
        .eq("game_number", puzzleData.game_number)
        .maybeSingle();
      if (existing) {
        existingResult = {
          status: existing.result === "win" ? "won" : "lost",
          attempts: existing.attempts,
        };
      }
    }

    res.json({
      gameNumber: puzzleData.game_number,
      date: puzzleData.puzzle_date,
      targetDate,
      resolvedTz,
      isWelcome,
      show: {
        id: puzzleData.tv_shows.id,
        title: puzzleData.tv_shows.title,
        year: puzzleData.tv_shows.year,
        posterUrl: puzzleData.tv_shows.poster_url,
        numberOfSeasons: puzzleData.tv_shows.number_of_seasons,
        numberOfEpisodes: puzzleData.tv_shows.number_of_episodes,
      },
      actors,
      existingResult,
    });
  } catch (err) {
    console.error("Error in /api/tv/puzzle:", err);
    res.status(500).json({ error: "Failed to load TV puzzle" });
  }
});

// ---------- /api/tv/search-shows ----------
router.get("/api/tv/search-shows", searchLimiter, async (req, res) => {
  const started = Date.now();

  try {
    const q = (req.query.query || "").trim();

    if (!q) {
      console.log(`[search-shows] empty query in ${Date.now() - started} ms`);
      return res.json([]);
    }

    if (q.length < 2) {
      console.log(
        `[search-shows] short query "${q}" (<2 chars) in ${Date.now() - started} ms`
      );
      return res.json([]);
    }

    const { data, error } = await supabase
      .from("tv_shows")
      .select("id, title, year, end_year, number_of_seasons, status")
      .ilike("title_normalized", `%${normalizeForSearch(q)}%`)
      .order("title", { ascending: true })
      .limit(20);

    const duration = Date.now() - started;

    if (error) {
      console.error(
        `[search-shows] ERROR for "${q}" after ${duration} ms:`,
        error
      );
      return res.status(500).json({ error: "Failed to search shows" });
    }

    if (!data || data.length === 0) {
      console.log(`[search-zero-shows] "${q}" → 0 results in ${duration} ms`);

      const fuzzyStarted = Date.now();
      const candidates = await getTvCandidates();
      const fuzzyResults = fuzzyFallback(candidates, q, 20);
      console.log(
        `[search-shows] [fuzzy fallback] for "${q}" took ${Date.now() - fuzzyStarted} ms, matched ${fuzzyResults.length}`
      );

      return res.json(
        fuzzyResults.map((s) => ({
          id: s.id,
          title: s.title,
          year: s.year,
          endYear: s.end_year,
          numberOfSeasons: s.number_of_seasons,
          status: s.status,
        }))
      );
    }

    console.log(
      `[search-shows] "${q}" → ${data.length} results in ${duration} ms`
    );

    return res.json(
      data.map((s) => ({
        id: s.id,
        title: s.title,
        year: s.year,
        endYear: s.end_year,
        numberOfSeasons: s.number_of_seasons,
        status: s.status,
      }))
    );
  } catch (err) {
    console.error(
      `[search-shows] exception after ${Date.now() - started} ms:`,
      err
    );
    return res.status(500).json({ error: "Failed to search shows" });
  }
});

// ---------- /api/tv/archive ----------
router.get("/api/tv/archive", async (req, res) => {
  try {
    const archive = await tvArchiveCache.get();
    res.json(archive);
  } catch (err) {
    console.error("Error in /api/tv/archive:", err);
    res.status(500).json({ error: "Failed to load TV archive" });
  }
});

module.exports = router;
