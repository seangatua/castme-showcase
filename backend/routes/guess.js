// routes/guess.js — scoring a guess and logging an actor reveal. Both
// serve movies AND TV in one handler via an internal gameType/isTv branch,
// not two separate routes.
const express = require("express");
const Sentry = require("../lib/sentry");
const supabase = require("../lib/supabaseClient");
const { gameActionLimiter } = require("../lib/rateLimiters");

const router = express.Router();

router.post("/api/guess", gameActionLimiter, async (req, res) => {
 try {
  const { guess, guessMovieId, answerTitle, gameNumber, anonId, gameType, preview } = req.body || {};

  const normalizedGuess  = (guess || "").trim().toLowerCase();
  const normalizedAnswer = (answerTitle || "").trim().toLowerCase();
  let outcome = !normalizedGuess ? "skip"
              : normalizedGuess === normalizedAnswer ? "correct" : "wrong";

   let sharedCast = null, sharedActors = [];
   let guessYear = null, yearDir = null, sharedGenres = [], creatorMatch = false, guessCreator = null, guessGenres = [];
   let guessPoster = null;
   if ((outcome === "wrong" || outcome === "correct") && guessMovieId) {
    const isTv        = (gameType || "movie") === "tv";
    const puzzleTable = isTv ? "tv_puzzles"   : "puzzles";
    const castTable   = isTv ? "tv_show_cast" : "movie_cast";
    const fkCol       = isTv ? "show_id"      : "movie_id";
    try {
      const { data: puzzle } = await supabase
        .from(puzzleTable).select(fkCol).eq("game_number", gameNumber).single();
      const answerId = puzzle?.[fkCol];

      if (answerId) {
        const [ans, gss] = await Promise.all([
          supabase.from(castTable).select("tmdb_actor_id, actor_name")
            .eq(fkCol, answerId).order("order_index", { ascending: true }).limit(6),
          supabase.from(castTable).select("tmdb_actor_id")
            .eq(fkCol, guessMovieId).order("order_index", { ascending: true }).limit(6),
        ]);
        const guessIds = new Set((gss.data || []).map((c) => c.tmdb_actor_id));
        const overlap  = (ans.data || []).filter((c) => guessIds.has(c.tmdb_actor_id));
        sharedCast   = overlap.length;
        sharedActors = overlap.map((c) => ({ name: c.actor_name, id: c.tmdb_actor_id }));
        const metaTable  = isTv ? "tv_shows" : "movies";
        const creatorCol = isTv ? "creator" : "director";
        const [gMeta, aMeta] = await Promise.all([
          supabase.from(metaTable).select(`year, genres, poster_url, ${creatorCol}`).eq("id", guessMovieId).single(),
          supabase.from(metaTable).select(`year, genres, ${creatorCol}`).eq("id", answerId).single(),
        ]);
        const gm = gMeta.data || {}, am = aMeta.data || {};
        guessYear = gm.year ?? null;
        guessPoster = gm.poster_url ?? null;
        if (gm.year != null && am.year != null) {
          yearDir = am.year > gm.year ? "newer" : am.year < gm.year ? "older" : "same";
        }
        const listOf = (s) => String(s || "").split(",").map((x) => x.trim()).filter(Boolean);
        const aGenresLower = new Set(listOf(am.genres).map((x) => x.toLowerCase()));
        sharedGenres = listOf(gm.genres).filter((x) => aGenresLower.has(x.toLowerCase()));
        guessGenres = listOf(gm.genres);
        const aCreatorsLower = new Set(listOf(am[creatorCol]).map((x) => x.toLowerCase()));
        creatorMatch = listOf(gm[creatorCol]).some((x) => aCreatorsLower.has(x.toLowerCase()));
        guessCreator = gm[creatorCol] || null;
      }
    } catch (e) { console.warn("proximity calc failed", e.message); }
  }

  // Log which actors this guess correctly connected to the puzzle — powers
  // the premium "cast recognition patterns" stat. Real (non-preview) guesses
  // only; wrong-but-overlapping guesses count same as the final correct one,
  // since both reflect genuinely recognizing that actor.
  if (!preview && anonId && sharedActors.length && (outcome === "wrong" || outcome === "correct")) {
    supabase
      .from("actor_recognitions")
      .insert(
        sharedActors.map((a) => ({
          anon_id: anonId,
          game_type: gameType === "tv" ? "tv" : "movie",
          game_number: gameNumber ?? null,
          actor_tmdb_id: a.id ?? null,
          actor_name: a.name ?? null,
        }))
      )
      .then(({ error }) => { if (error) console.error("[actor-recognitions] insert error:", error); })
      .catch((e) => console.error("[actor-recognitions] insert failed:", e.message));
  }

  console.log(`[guess-submit]${preview ? "[PREVIEW]" : ""}[${gameType ? gameType : "movie"}]`, {
    preview: !!preview,
    gameType: gameType || "movie",
    gameNumber,
    guess,
    answerTitle,
    outcome,
    anonId,
    time: new Date().toISOString(),
  });
  return res.json({ outcome, sharedCast, sharedActors, guessYear, yearDir, sharedGenres, creatorMatch, guessCreator, guessGenres, guessPoster });
 } catch (err) {
  console.error("Error in /api/guess:", err);
  Sentry.captureException(err);
  res.status(500).json({ error: "Failed to process guess" });
 }
});

// ---------- /api/reveal-actor ----------
router.post("/api/reveal-actor", gameActionLimiter, (req, res) => {
  try {
    const { gameNumber, actorIndex, actorName, anonId, gameType } = req.body || {};

    console.log(`[reveal-actor][${gameType ? gameType : "movie"}]`, {
      gameType: gameType || "movie",
      gameNumber,
      actorIndex,
      actorName,
      anonId,
      time: new Date().toISOString(),
    });

    res.status(204).end();
  } catch (err) {
    Sentry.captureException(err);
    res.status(500).json({ error: "Failed to record reveal" });
  }
});

module.exports = router;
