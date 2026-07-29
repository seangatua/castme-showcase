// routes/archive.js — the generic (movies) archive list and the shared
// archive-record endpoint used across game types. TV and Connections have
// their own archive routes living in routes/tv.js and routes/connections.js.
const express = require("express");
const supabase = require("../lib/supabaseClient");
const { getEntitlements } = require("../lib/entitlements");
const { makeCache } = require("../lib/ttlCache");

const router = express.Router();

// Identical for every caller (no anonId/entitlement branching) — safe to
// cache the whole mapped list. 5 min TTL matches the existing candidate
// caches: long enough to absorb repeated hits, short enough that a same-day
// admin fix shows up without a restart.
const archiveCache = makeCache({
  ttlMs: 5 * 60_000,
  fetch: async () => {
    const { data, error } = await supabase
      .from("puzzles")
      .select(`
        game_number,
        puzzle_date,
        movies (
          title
        )
      `)
      .lte("puzzle_date", new Date().toISOString().slice(0, 10))
      .order("puzzle_date", { ascending: false });

    if (error) throw error;

    return (data || []).map((p) => {
      const dateStr = typeof p.puzzle_date === "string"
        ? p.puzzle_date.slice(0, 10)
        : new Date(p.puzzle_date).toISOString().slice(0, 10);

      return {
        gameNumber: p.game_number,
        date: dateStr,
        movie: {
          title: p.movies?.title || "",
        },
      };
    });
  },
});

router.post("/api/archive/record", async (req, res) => {
  try {
    const { anonId, gameNumber, puzzleDate, result, attempts, gameType } = req.body || {};
      if (!anonId || !gameNumber || !result) {
        return res.status(400).json({ error: "Missing required fields" });
      }

    const ent = await getEntitlements(anonId);

    const { error } = await supabase.from("archived_player_games").insert({
      anon_id: anonId,
      game_number: gameNumber,
      puzzle_date: puzzleDate,
      result,
      attempts,
      game_type: gameType === "tv" ? "tv" : "movie",
      premium: ent.premium,
    });

    if (error) {
      console.error("Error recording archive game:", error);
      return res.status(500).json({ error: "Failed to record" });
    }

    res.status(201).json({ ok: true });
  } catch (err) {
    console.error("Error in /api/archive/record:", err);
    res.status(500).json({ error: "Unexpected error" });
  }
});

router.get("/api/archive", async (req, res) => {
  try {
    const archive = await archiveCache.get();
    res.json(archive);
  } catch (err) {
    console.error("Error in /api/archive:", err);
    res.status(500).json({ error: "Failed to load archive" });
  }
});

module.exports = router;
