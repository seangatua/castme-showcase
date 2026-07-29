// routes/stats.js — movies/TV player stats. Each route serves both game
// types via an internal isTV branch, not two separate routes.
const express = require("express");
const { formatInTimeZone } = require("date-fns-tz");
const supabase = require("../lib/supabaseClient");
const { getEntitlements } = require("../lib/entitlements");

const router = express.Router();

// ---------- /api/stats ----------
router.get("/api/stats", async (req, res) => {
  try {
    const anonId = (req.query.anonId || "").trim();
    const gameType = (req.query.gameType || "movie").trim();
    const isTV = gameType === "tv";

    if (!anonId) {
      return res.status(400).json({ error: "anonId is required" });
    }

    // Always fetch player_stats for player-level flags (premium, archive_access, hard_mode_access)
    const { data: playerFlags } = await supabase
      .from("player_stats")
      .select("premium, archive_access, hard_mode_access")
      .eq("anon_id", anonId)
      .maybeSingle();

    // Shared across movies/TV — has this anon_id ever played ANY archive puzzle?
    const { data: archivePlay } = await supabase
      .from("archived_player_games")
      .select("anon_id")
      .eq("anon_id", anonId)
      .limit(1)
      .maybeSingle();
    const hasPlayedArchive = !!archivePlay;

    const statsTable = isTV ? "tv_player_stats" : "player_stats";
    const puzzleTable = isTV ? "tv_puzzles" : "puzzles";

    const { data, error } = await supabase
      .from(statsTable)
      .select("*")
      .eq("anon_id", anonId)
      .maybeSingle();

    if (error) {
      console.error(`Supabase ${statsTable} fetch error:`, error);
      return res.status(500).json({ error: "Failed to fetch stats" });
    }

    if (!data) {
      const defaultStats = {
        anon_id: anonId,
        total_games: 0,
        wins: 0,
        losses: 0,
        current_streak: 0,
        best_streak: 0,
        total_guesses_on_wins: 0,
        guess_distribution: [0, 0, 0, 0, 0, 0, 0],
        last_game_number: null,
        is_initialized: false,
        // always attach player-level flags
        premium: playerFlags?.premium ?? false,
        archive_access: playerFlags?.archive_access ?? false,
        hard_mode_access: playerFlags?.hard_mode_access ?? false,
        has_played_archive: hasPlayedArchive,
      };
      return res.json({ stats: defaultStats });
    }

    let currentStreak = data.current_streak || 0;
    if (currentStreak > 0 && data.last_game_number !== null) {
      const todayStr = formatInTimeZone(new Date(), "UTC", "yyyy-MM-dd");
      const { data: todayPuzzle } = await supabase
        .from(puzzleTable)
        .select("game_number")
        .eq("puzzle_date", todayStr)
        .maybeSingle();
      if (todayPuzzle && (todayPuzzle.game_number - data.last_game_number) > 1) {
        currentStreak = 0;
      }
    }

    const hydrated = {
      ...data,
      current_streak: currentStreak,
      is_initialized: true,
      // always attach player-level flags
      premium: playerFlags?.premium ?? data.premium ?? false,
      archive_access: playerFlags?.archive_access ?? data.archive_access ?? false,
      hard_mode_access: playerFlags?.hard_mode_access ?? data.hard_mode_access ?? false,
      has_played_archive: hasPlayedArchive,
    };

    return res.json({ stats: hydrated });
  } catch (err) {
    console.error("Error in /api/stats:", err);
    res.status(500).json({ error: "Failed to load stats" });
  }
});

// ---------- /api/stats/apply-result ----------
router.post("/api/stats/apply-result", async (req, res) => {
  try {
    const { anonId, result, guessesUsed, gameNumber, isHardMode, gameType } = req.body || {};
    const isTV = gameType === "tv";
    const statsTable = isTV ? "tv_player_stats" : "player_stats";
    const gamesTable = isTV ? "tv_player_games" : "player_games";

    if (!anonId || !result) {
      return res.status(400).json({ error: "anonId and result are required" });
    }
    if (!["won", "lost"].includes(result)) {
      return res.status(400).json({ error: "Invalid result" });
    }

    const attempts = Number.isFinite(guessesUsed) ? guessesUsed : null;

    const { data: current, error } = await supabase
       .from(statsTable)
      .select("*")
      .eq("anon_id", anonId)
      .maybeSingle();

    if (error) {
      console.error("Supabase player_stats fetch (apply-result) error:", error);
      return res.status(500).json({ error: "Failed to fetch stats" });
    }

    // Guard against double-counting: if this exact anon_id already has a
    // recorded result for this exact game_number, this is a resubmission
    // (e.g. the same identity finishing today's puzzle on a second
    // device via device sync) — first result recorded wins, don't
    // increment total_games/streak/etc a second time for one game.
    if (gameNumber != null) {
      const { data: existingGame, error: existingGameError } = await supabase
        .from(gamesTable)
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

    if (!current) {
      console.log(`[user-init][${gameType ? gameType : "movie"}]`, {
        user: anonId,
        gameType: gameType || "movie",
        createdAt: new Date().toISOString(),
      });
    }

    const base = current || {
      anon_id: anonId,
      total_games: 0,
      wins: 0,
      losses: 0,
      current_streak: 0,
      best_streak: 0,
      total_guesses_on_wins: 0,
      guess_distribution: [0, 0, 0, 0, 0, 0, 0],
      hard_mode_games: 0,
      hard_mode_wins: 0,
      hard_mode_guess_distribution: [0, 0, 0, 0, 0, 0, 0],
      last_game_number: null,
    };

    const dist = Array.isArray(base.guess_distribution)
      ? [...base.guess_distribution]
      : [0, 0, 0, 0, 0, 0, 0];

    const hardDist = Array.isArray(base.hard_mode_guess_distribution)
      ? [...base.hard_mode_guess_distribution]
      : [0, 0, 0, 0, 0, 0, 0];

    let next = { ...base };
    next.total_games += 1;

    const lastGame = base.last_game_number;
    const currentGame = gameNumber;
    const skippedDay = lastGame !== null && currentGame !== null && (currentGame - lastGame) > 1;

    if (result === "won") {
      next.wins += 1;
      if (skippedDay) {
        next.current_streak = 1;
      } else {
        next.current_streak += 1;
      }
      if (next.current_streak > next.best_streak) {
        next.best_streak = next.current_streak;
      }
      if (typeof attempts === "number" && attempts > 0) {
        next.total_guesses_on_wins += attempts;
        const idx = Math.min(6, Math.max(1, attempts)) - 1;
        dist[idx] = (dist[idx] || 0) + 1;
      }
    } else {
      next.losses += 1;
      next.current_streak = 0;
      dist[6] = (dist[6] || 0) + 1;
    }

    // Hard mode tracking
    if (isHardMode) {
      next.hard_mode_games = (next.hard_mode_games || 0) + 1;
      if (result === "won") {
        next.hard_mode_wins = (next.hard_mode_wins || 0) + 1;
        if (typeof attempts === "number" && attempts > 0) {
          const idx = Math.min(6, Math.max(1, attempts)) - 1;
          hardDist[idx] = (hardDist[idx] || 0) + 1;
        }
      } else {
        hardDist[6] = (hardDist[6] || 0) + 1;
      }
    }

    next.guess_distribution = dist;
    next.hard_mode_guess_distribution = hardDist;
    if (isTV) {
      delete next.hard_mode_games;
      delete next.hard_mode_wins;
      delete next.hard_mode_guess_distribution;
    }
    next.last_game_number = gameNumber ?? next.last_game_number;
    next.updated_at = new Date().toISOString();

    console.log(`[stats-update][${gameType ? gameType : "movie"}]`, {
      anonId,
      gameType: gameType || "movie",
      result,
      attempts,
      gameNumber,
      snapshot: {
        total_games: next.total_games,
        wins: next.wins,
        losses: next.losses,
        current_streak: next.current_streak,
        best_streak: next.best_streak,
        total_guesses_on_wins: next.total_guesses_on_wins,
        guess_distribution: next.guess_distribution,
        last_game_number: next.last_game_number,
        hard_mode_games: next.hard_mode_games ?? 0,
        hard_mode_wins: next.hard_mode_wins ?? 0,
        hard_mode_guess_distribution: next.hard_mode_guess_distribution ?? [],
      },
      time: next.updated_at,
    });

    const { is_initialized, ...payload } = next;

    const { data: upserted, error: upsertError } = await supabase
      .from(statsTable)
      .upsert(payload, { onConflict: "anon_id" })
      .select()
      .single();

    if (upsertError) {
      console.error("Supabase player_stats upsert error:", upsertError);
      return res.status(500).json({ error: "Failed to update stats" });
    }

    const { error: pgError } = await supabase
      .from(gamesTable)
      .upsert(
        {
          anon_id: anonId,
          game_number: gameNumber ?? next.last_game_number,
          result: result === "won" ? "win" : "loss",
          attempts: typeof attempts === "number" ? attempts : null,
          ...(isTV ? {} : { is_hard_mode: !!isHardMode }),
        },
        { onConflict: "anon_id,game_number" }
      );

    if (pgError) {
      console.error("[player_games upsert error]", pgError);
    }

    return res.json({ stats: { ...upserted, is_initialized: true } });
  } catch (err) {
    console.error("Error in /api/stats/apply-result:", err);
    res.status(500).json({ error: "Failed to apply result" });
  }
});

// ---------- /api/stats/depth (Premium — rank, hardest solves, best categories, top recognized actors) ----------
router.get("/api/stats/depth", async (req, res) => {
  try {
    const anonId = (req.query.anonId || "").trim();
    const isTV = req.query.gameType === "tv";
    if (!anonId) return res.status(400).json({ error: "anonId required" });

    const ent = await getEntitlements(anonId);
    if (!ent.premium) {
      return res.status(403).json({ locked: true, reason: "premium_stats_depth" });
    }

    const gamesTable = isTV ? "tv_player_games" : "player_games";
    const puzzlesTable = isTV ? "tv_puzzles" : "puzzles";
    const fkCol = isTV ? "show_id" : "movie_id";
    const metaTable = isTV ? "tv_shows" : "movies";

    // ---- Rank vs all players (percentile by win rate; premium/wins live on
    // the movie-side player_stats table regardless of which mode you're viewing) ----
    const { data: allStats } = await supabase
      .from("player_stats")
      .select("anon_id, wins, total_games")
      .gt("total_games", 0);

    let rank = null;
    if (allStats && allStats.length) {
      const withRate = allStats.map((p) => ({ anon_id: p.anon_id, rate: p.wins / p.total_games }));
      const me = withRate.find((p) => p.anon_id === anonId);
      if (me) {
        const worse = withRate.filter((p) => p.rate < me.rate).length;
        // Deliberately not returning total player count to the client — don't
        // want to expose how many people play the game.
        rank = { percentile: Math.round((worse / withRate.length) * 100) };
      }
    }

    // ---- Pull this player's game history for this mode ----
    const { data: myGames } = await supabase
      .from(gamesTable)
      .select("game_number, result, attempts")
      .eq("anon_id", anonId);

    const gameNumbers = [...new Set((myGames || []).map((g) => g.game_number))].filter(Boolean);
    const puzzleMeta = {};
    if (gameNumbers.length) {
      const { data: puzzles } = await supabase
        .from(puzzlesTable)
        .select(`game_number, ${metaTable}(title, poster_url, genres)`)
        .in("game_number", gameNumbers);
      for (const p of puzzles || []) {
        puzzleMeta[p.game_number] = {
          title: p[metaTable]?.title || null,
          poster: p[metaTable]?.poster_url || null,
          genres: p[metaTable]?.genres || "",
        };
      }
    }

    // ---- Hardest solves: won games, most attempts first ----
    const hardestSolves = (myGames || [])
      .filter((g) => g.result === "win" && typeof g.attempts === "number")
      .sort((a, b) => b.attempts - a.attempts)
      .slice(0, 5)
      .map((g) => ({
        gameNumber: g.game_number,
        attempts: g.attempts,
        title: puzzleMeta[g.game_number]?.title || null,
        poster: puzzleMeta[g.game_number]?.poster || null,
      }));

    // ---- Best categories: genre win rate, min 2 games in that genre ----
    const genreTally = {};
    for (const g of myGames || []) {
      const genres = String(puzzleMeta[g.game_number]?.genres || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      for (const genre of genres) {
        if (!genreTally[genre]) genreTally[genre] = { wins: 0, games: 0 };
        genreTally[genre].games += 1;
        if (g.result === "win") genreTally[genre].wins += 1;
      }
    }
    const bestCategories = Object.entries(genreTally)
      .filter(([, v]) => v.games >= 2)
      .map(([genre, v]) => ({ genre, winRate: Math.round((v.wins / v.games) * 100), games: v.games }))
      .sort((a, b) => b.winRate - a.winRate)
      .slice(0, 3);

    // ---- Top recognized actors ----
    const { data: recogs } = await supabase
      .from("actor_recognitions")
      .select("actor_name")
      .eq("anon_id", anonId)
      .eq("game_type", isTV ? "tv" : "movie");

    const actorTally = {};
    for (const r of recogs || []) {
      if (!r.actor_name) continue;
      actorTally[r.actor_name] = (actorTally[r.actor_name] || 0) + 1;
    }
    const topActors = Object.entries(actorTally)
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);

    res.json({ rank, hardestSolves, bestCategories, topActors });
  } catch (err) {
    console.error("[stats-depth] error:", err);
    res.status(500).json({ error: "Failed to load stats depth" });
  }
});

// Distribution of guesses-to-solve across all players for one specific
// puzzle (today's, in practice) — premium, mirrors /api/stats/depth's gate.
router.get("/api/stats/today-distribution", async (req, res) => {
  try {
    const anonId = (req.query.anonId || "").trim();
    const gameNumber = parseInt(req.query.gameNumber, 10);
    const isTV = req.query.gameType === "tv";
    if (!anonId) return res.status(400).json({ error: "anonId required" });
    if (!gameNumber) return res.status(400).json({ error: "gameNumber required" });

    const ent = await getEntitlements(anonId);
    if (!ent.premium) {
      return res.status(403).json({ locked: true, reason: "premium_today_distribution" });
    }

    const gamesTable = isTV ? "tv_player_games" : "player_games";
    const { data, error } = await supabase
      .from(gamesTable)
      .select("result, attempts")
      .eq("game_number", gameNumber);

    if (error) {
      console.error("[today-distribution] error:", error);
      return res.status(500).json({ error: "Failed to load distribution" });
    }

    // index 0-5 = win in 1-6 guesses, index 6 = loss
    const distribution = [0, 0, 0, 0, 0, 0, 0];
    for (const row of data || []) {
      if (row.result === "win" && typeof row.attempts === "number") {
        const idx = Math.min(6, Math.max(1, row.attempts)) - 1;
        distribution[idx]++;
      } else {
        distribution[6]++;
      }
    }

    res.json({ distribution, totalPlayers: (data || []).length, gameNumber });
  } catch (err) {
    console.error("[today-distribution] error:", err);
    res.status(500).json({ error: "Failed to load distribution" });
  }
});

module.exports = router;
