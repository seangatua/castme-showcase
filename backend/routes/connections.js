// routes/connections.js
//
// Security note: tier (and movie_id) is the entire answer key for
// this game — a puzzle payload with all 16 actors' tiers attached
// is solved by inspection. Tier is only ever revealed per-guess,
// scoped to the 4 tiles just submitted.
const express = require("express");
const { formatInTimeZone } = require("date-fns-tz");
const supabase = require("../lib/supabaseClient");
const { isWithinFreeWindow, zonedTodayYYYYMMDD, addZonedDays } = require("../lib/dateUtils");
const { getEntitlements } = require("../lib/entitlements");
const { gameActionLimiter } = require("../lib/rateLimiters");
const { makeCache, makeKeyedCache } = require("../lib/ttlCache");

const router = express.Router();

// Identical for every caller (no anonId/entitlement branching) — safe to
// cache the whole mapped list. See routes/archive.js for the same pattern.
const connectionsArchiveCache = makeCache({
  ttlMs: 5 * 60_000,
  fetch: async () => {
    const { data, error } = await supabase
      .from("connections_puzzles")
      .select("game_number, puzzle_date")
      .lte("puzzle_date", new Date().toISOString().slice(0, 10))
      .order("puzzle_date", { ascending: false });

    if (error) throw error;

    // Deliberately omits movie titles, unlike /api/archive — listing many
    // days at once here would hand over dozens of days' full answer keys.
    return (data || []).map((p) => ({
      gameNumber: p.game_number,
      date: typeof p.puzzle_date === "string" ? p.puzzle_date.slice(0, 10) : new Date(p.puzzle_date).toISOString().slice(0, 10),
    }));
  },
});

// Caches only the puzzle-metadata + actors DB fetches, keyed by
// targetDate. See routes/puzzle.js's identical pattern for the rationale
// (entitlement gate stays outside the cache).
const connectionsPuzzleDataCache = makeKeyedCache({
  ttlMs: 5 * 60_000,
  fetch: async (targetDate) => {
    const { data: puzzleData, error: puzzleError } = await supabase
      .from("connections_puzzles")
      .select("id, game_number, puzzle_date, game_type")
      .eq("puzzle_date", targetDate)
      .limit(1)
      .single();

    // Matches the route's original merged 404 ("not found" and a genuine
    // Supabase error were never distinguished here) — actorError below is
    // the one real fetch failure, left to throw to the route's own catch.
    if (puzzleError || !puzzleData) return null;

    const { data: actorRows, error: actorError } = await supabase
      .from("connections_puzzle_actors")
      .select("tmdb_actor_id, actor_name, character_name, profile_url")
      .eq("connections_puzzle_id", puzzleData.id);

    if (actorError) {
      console.error("Supabase connections_puzzle_actors error:", actorError);
      throw actorError;
    }

    // No tier, no movie_id — see security note above.
    const actors = (actorRows || []).map((a) => ({
      tmdbActorId: a.tmdb_actor_id,
      name: a.actor_name,
      characterName: a.character_name,
      profileUrl: a.profile_url,
    }));

    return { puzzleData, actors };
  },
});

// ---------- /api/connections/puzzle ----------
router.get("/api/connections/puzzle", async (req, res) => {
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

    // See /api/puzzle's identical guard for the rationale.
    if (targetDate > todayStr) {
      return res.status(404).json({ error: `Connections puzzle not found for date ${targetDate}` });
    }

    const cached = await connectionsPuzzleDataCache.get(targetDate);
    if (!cached) {
      return res.status(404).json({ error: `Connections puzzle not found for date ${targetDate}` });
    }
    const { puzzleData, actors } = cached;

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

    // source=admin-dashboard: the analytics page's own "today's puzzle
    // numbers" preview hits this same player-facing route on every load —
    // exclude it so it doesn't show up as player-request telemetry.
    if (req.query.source !== "admin-dashboard") {
      console.log(`[connections-puzzle-request]${isArchive ? "[ARCHIVE]" : ""}`, {
        day: dayParam,
        targetDate,
        gameNumber: puzzleData.game_number,
        gameType: puzzleData.game_type,
      });
    }

    // Device-sync support: see /api/puzzle's identical block for rationale.
    let existingResult = null;
    if (dayParam === "today" && anonId) {
      const { data: existing } = await supabase
        .from("connections_player_games")
        .select("result, mistakes")
        .eq("anon_id", anonId)
        .eq("game_number", puzzleData.game_number)
        .maybeSingle();
      if (existing) {
        existingResult = {
          status: existing.result === "win" ? "won" : "lost",
          mistakes: existing.mistakes,
        };
      }
    }

    res.json({
      gameNumber: puzzleData.game_number,
      date: puzzleData.puzzle_date,
      gameType: puzzleData.game_type,
      actors,
      existingResult,
    });
  } catch (err) {
    console.error("Error in /api/connections/puzzle:", err);
    res.status(500).json({ error: "Failed to load puzzle" });
  }
});

// ---------- /api/connections/guess ----------
router.post("/api/connections/guess", gameActionLimiter, async (req, res) => {
  try {
    const { gameNumber, tmdbActorIds } = req.body || {};
    if (!gameNumber || !Array.isArray(tmdbActorIds) || tmdbActorIds.length !== 4) {
      return res.status(400).json({ error: "gameNumber and exactly 4 tmdbActorIds are required" });
    }

    const { data: puzzleRow, error: puzzleError } = await supabase
      .from("connections_puzzles")
      .select("id, game_type")
      .eq("game_number", gameNumber)
      .maybeSingle();

    if (puzzleError || !puzzleRow) {
      return res.status(404).json({ error: "Puzzle not found" });
    }

    const { data: actorRows, error: actorError } = await supabase
      .from("connections_puzzle_actors")
      .select("tmdb_actor_id, movie_id, tv_show_id, tier, character_name, actor_name")
      .eq("connections_puzzle_id", puzzleRow.id)
      .in("tmdb_actor_id", tmdbActorIds);

    if (actorError || !actorRows || actorRows.length !== 4) {
      console.error("Supabase connections guess lookup error:", actorError);
      return res.status(400).json({ error: "Invalid tile selection" });
    }

    const contentId = (a) => a.movie_id ?? a.tv_show_id;
    const byContent = {};
    for (const a of actorRows) {
      const key = contentId(a);
      byContent[key] = byContent[key] || [];
      byContent[key].push(a);
    }
    const tiers = {};
    for (const a of actorRows) tiers[a.tmdb_actor_id] = a.tier;

    const groupSizes = Object.values(byContent).map((g) => g.length);
    const isCorrect = groupSizes.length === 1 && groupSizes[0] === 4;

    if (isCorrect) {
      const solved = actorRows[0];
      const solvedContentId = contentId(solved);
      const table = puzzleRow.game_type === "tv" ? "tv_shows" : "movies";
      const { data: contentRow } = await supabase
        .from(table)
        .select("title, year, poster_url")
        .eq("id", solvedContentId)
        .maybeSingle();

      const characterNames = {};
      for (const a of actorRows) characterNames[a.tmdb_actor_id] = a.character_name;

      console.log("[connections-guess]", {
        gameNumber,
        actorNames: actorRows.map((a) => a.actor_name),
        correct: true,
        oneAway: false,
        movieId: solvedContentId,
        movieTitle: contentRow?.title || null,
      });

      return res.json({
        correct: true,
        tier: solved.tier,
        movieId: solvedContentId,
        movieTitle: contentRow?.title || null,
        movieYear: contentRow?.year || null,
        posterUrl: contentRow?.poster_url || null,
        tiers,
        characterNames,
      });
    }

    const oneAway = groupSizes.some((size) => size === 3);
    console.log("[connections-guess]", {
      gameNumber,
      actorNames: actorRows.map((a) => a.actor_name),
      correct: false,
      oneAway,
    });
    return res.json({ correct: false, oneAway, tiers });
  } catch (err) {
    console.error("Error in /api/connections/guess:", err);
    res.status(500).json({ error: "Unexpected error" });
  }
});

// ---------- /api/connections/reveal-all ----------
// Called once when the 4th mistake ends the game, to populate the loss
// screen with whichever groups the player never solved.
router.post("/api/connections/reveal-all", gameActionLimiter, async (req, res) => {
  try {
    const { gameNumber, solvedMovieIds } = req.body || {};
    if (!gameNumber) return res.status(400).json({ error: "gameNumber required" });

    const { data: puzzleRow, error: puzzleError } = await supabase
      .from("connections_puzzles")
      .select("id, game_type")
      .eq("game_number", gameNumber)
      .maybeSingle();

    if (puzzleError || !puzzleRow) return res.status(404).json({ error: "Puzzle not found" });

    const { data: contentRows, error: contentError } = await supabase
      .from("connections_puzzle_movies")
      .select("movie_id, tv_show_id, tier")
      .eq("connections_puzzle_id", puzzleRow.id);

    if (contentError) return res.status(500).json({ error: "Failed to load puzzle" });

    const contentId = (row) => row.movie_id ?? row.tv_show_id;
    const solvedSet = new Set(solvedMovieIds || []);
    const remainingRows = contentRows.filter((m) => !solvedSet.has(contentId(m)));
    const remainingIds = remainingRows.map(contentId);
    const table = puzzleRow.game_type === "tv" ? "tv_shows" : "movies";
    const actorContentCol = puzzleRow.game_type === "tv" ? "tv_show_id" : "movie_id";

    const [{ data: actorRows }, { data: contentDetails }] = await Promise.all([
      supabase
        .from("connections_puzzle_actors")
        .select("tier, movie_id, tv_show_id, tmdb_actor_id, actor_name, character_name")
        .eq("connections_puzzle_id", puzzleRow.id)
        .in(actorContentCol, remainingIds),
      supabase.from(table).select("id, title, year, poster_url").in("id", remainingIds),
    ]);

    const detailsById = {};
    for (const m of contentDetails || []) detailsById[m.id] = m;

    const groups = remainingRows.map((m) => {
      const cid = contentId(m);
      return {
        tier: m.tier,
        movieId: cid,
        movieTitle: detailsById[cid]?.title || null,
        movieYear: detailsById[cid]?.year || null,
        posterUrl: detailsById[cid]?.poster_url || null,
        actors: (actorRows || [])
          .filter((a) => contentId(a) === cid)
          .map((a) => ({ tmdbActorId: a.tmdb_actor_id, name: a.actor_name, characterName: a.character_name })),
      };
    });

    res.json({ groups });
  } catch (err) {
    console.error("Error in /api/connections/reveal-all:", err);
    res.status(500).json({ error: "Unexpected error" });
  }
});

// ---------- /api/connections/stats ----------
router.get("/api/connections/stats", async (req, res) => {
  try {
    const anonId = (req.query.anonId || "").trim();
    if (!anonId) return res.status(400).json({ error: "anonId is required" });

    const { data: playerFlags } = await supabase
      .from("player_stats")
      .select("premium, archive_access, hard_mode_access")
      .eq("anon_id", anonId)
      .maybeSingle();

    const { data: archivePlay } = await supabase
      .from("connections_archived_player_games")
      .select("anon_id")
      .eq("anon_id", anonId)
      .limit(1)
      .maybeSingle();
    const hasPlayedArchive = !!archivePlay;

    const { data, error } = await supabase
      .from("connections_player_stats")
      .select("*")
      .eq("anon_id", anonId)
      .maybeSingle();

    if (error) {
      console.error("Supabase connections_player_stats fetch error:", error);
      return res.status(500).json({ error: "Failed to fetch stats" });
    }

    if (!data) {
      return res.json({
        stats: {
          anon_id: anonId,
          total_games: 0,
          wins: 0,
          losses: 0,
          current_streak: 0,
          best_streak: 0,
          mistake_distribution: [0, 0, 0, 0, 0],
          last_game_number: null,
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
        .from("connections_puzzles")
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
        is_initialized: true,
        premium: playerFlags?.premium ?? false,
        archive_access: playerFlags?.archive_access ?? false,
        hard_mode_access: playerFlags?.hard_mode_access ?? false,
        has_played_archive: hasPlayedArchive,
      },
    });
  } catch (err) {
    console.error("Error in /api/connections/stats:", err);
    res.status(500).json({ error: "Failed to load stats" });
  }
});

// ---------- /api/connections/stats/apply-result ----------
router.post("/api/connections/stats/apply-result", async (req, res) => {
  try {
    const { anonId, result, mistakes, gameNumber, solveOrder } = req.body || {};
    if (!anonId || !result) return res.status(400).json({ error: "anonId and result are required" });
    if (!["won", "lost"].includes(result)) return res.status(400).json({ error: "Invalid result" });

    const mistakeCount = Number.isFinite(mistakes) ? mistakes : null;

    const { data: current, error } = await supabase
      .from("connections_player_stats")
      .select("*")
      .eq("anon_id", anonId)
      .maybeSingle();

    if (error) {
      console.error("Supabase connections_player_stats fetch (apply-result) error:", error);
      return res.status(500).json({ error: "Failed to fetch stats" });
    }

    // Guard against double-counting: if this exact anon_id already has a
    // recorded result for this exact game_number, this is a resubmission
    // (e.g. the same identity finishing today's puzzle on a second
    // device via device sync) — first result recorded wins, don't
    // increment total_games/streak/etc a second time for one game.
    if (gameNumber != null) {
      const { data: existingGame, error: existingGameError } = await supabase
        .from("connections_player_games")
        .select("anon_id")
        .eq("anon_id", anonId)
        .eq("game_number", gameNumber)
        .maybeSingle();

      if (existingGameError) {
        console.error("Supabase existing-game check error:", existingGameError);
        return res.status(500).json({ error: "Failed to fetch stats" });
      }

      if (existingGame) {
        return res.json({ stats: { ...(current || { anon_id: anonId }), is_initialized: true } });
      }
    }

    const base = current || {
      anon_id: anonId,
      total_games: 0,
      wins: 0,
      losses: 0,
      current_streak: 0,
      best_streak: 0,
      mistake_distribution: [0, 0, 0, 0, 0],
      last_game_number: null,
    };

    const dist = Array.isArray(base.mistake_distribution) && base.mistake_distribution.length === 5
      ? [...base.mistake_distribution]
      : [0, 0, 0, 0, 0];

    let next = { ...base };
    next.total_games += 1;

    const lastGame = base.last_game_number;
    const currentGame = gameNumber;
    const skippedDay = lastGame !== null && currentGame !== null && (currentGame - lastGame) > 1;

    if (result === "won") {
      next.wins += 1;
      next.current_streak = skippedDay ? 1 : next.current_streak + 1;
      if (next.current_streak > next.best_streak) next.best_streak = next.current_streak;
      if (typeof mistakeCount === "number") {
        const idx = Math.min(3, Math.max(0, mistakeCount));
        dist[idx] = (dist[idx] || 0) + 1;
      }
    } else {
      next.losses += 1;
      next.current_streak = 0;
      dist[4] = (dist[4] || 0) + 1;
    }

    next.mistake_distribution = dist;
    next.last_game_number = gameNumber ?? next.last_game_number;
    next.updated_at = new Date().toISOString();

    console.log("[connections-stats-update]", {
      anonId,
      result,
      mistakes: mistakeCount,
      gameNumber,
      snapshot: {
        total_games: next.total_games,
        wins: next.wins,
        losses: next.losses,
        current_streak: next.current_streak,
        best_streak: next.best_streak,
        mistake_distribution: next.mistake_distribution,
        last_game_number: next.last_game_number,
      },
      time: next.updated_at,
    });

    const { data: upserted, error: upsertError } = await supabase
      .from("connections_player_stats")
      .upsert(next, { onConflict: "anon_id" })
      .select()
      .single();

    if (upsertError) {
      console.error("Supabase connections_player_stats upsert error:", upsertError);
      return res.status(500).json({ error: "Failed to update stats" });
    }

    const { error: pgError } = await supabase
      .from("connections_player_games")
      .upsert(
        {
          anon_id: anonId,
          game_number: gameNumber ?? next.last_game_number,
          result: result === "won" ? "win" : "loss",
          mistakes: mistakeCount ?? 0,
          solve_order: solveOrder ?? null,
        },
        { onConflict: "anon_id,game_number" }
      );

    if (pgError) console.error("[connections_player_games upsert error]", pgError);

    return res.json({ stats: { ...upserted, is_initialized: true } });
  } catch (err) {
    console.error("Error in /api/connections/stats/apply-result:", err);
    res.status(500).json({ error: "Failed to apply result" });
  }
});

// ---------- /api/connections/archive ----------
router.get("/api/connections/archive", async (req, res) => {
  try {
    const archive = await connectionsArchiveCache.get();
    res.json(archive);
  } catch (err) {
    console.error("Error in /api/connections/archive:", err);
    res.status(500).json({ error: "Failed to load archive" });
  }
});

// ---------- /api/connections/archive/record ----------
router.post("/api/connections/archive/record", async (req, res) => {
  try {
    const { anonId, gameNumber, puzzleDate, result, mistakes } = req.body || {};
    if (!anonId || !gameNumber || !["won", "lost"].includes(result)) {
      return res.status(400).json({ error: "Missing or invalid required fields" });
    }

    const ent = await getEntitlements(anonId);

    const { error } = await supabase.from("connections_archived_player_games").insert({
      anon_id: anonId,
      game_number: gameNumber,
      puzzle_date: puzzleDate,
      result: result === "won" ? "win" : "loss",
      mistakes: Number.isFinite(mistakes) ? mistakes : 0,
      premium: ent.premium,
    });

    if (error) {
      console.error("Error recording connections archive game:", error);
      return res.status(500).json({ error: "Failed to record" });
    }

    res.status(201).json({ ok: true });
  } catch (err) {
    console.error("Error in /api/connections/archive/record:", err);
    res.status(500).json({ error: "Unexpected error" });
  }
});

module.exports = router;
