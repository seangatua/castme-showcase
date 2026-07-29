// lib/botPathResolver.js — resolves a puzzle's cast + tmdb_id/year, picks the
// actor sequence (full reversed cast for normal mode, seededShuffle(...)
// .slice(0,3) for Hard Mode — MUST match GameBoard.jsx's actor-selection
// exactly), fetches actor credits (cache-first, bounded concurrency), and
// runs the pure botSolver. Shared by routes/botPath.js (adds the premium
// gate + HTTP mapping) and cron/warmBotPaths.js (just wants the DB-cache
// side effect of getActorCredits, discards the result).
const supabase = require("./supabaseClient");
const { getActorCredits } = require("./actorCreditsCache");
const { buildBotPath } = require("./botSolver");
const { seededShuffle } = require("./seededShuffle");

const HARD_MODE_ACTOR_COUNT = 3;
// Bounded parallelism against TMDB's rate limit -- not empirically tuned
// against this API key's actual ceiling, adjust here if 429s prove frequent.
const CREDIT_FETCH_CONCURRENCY = 5;

async function mapWithConcurrency(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

// Returns null if no puzzle/cast found for gameNumber; throws on genuine
// DB/TMDB-layer errors (caller decides how to map to a response).
async function resolveBotPath({ gameNumber, isTV, isHardMode }) {
  const mediaType = isTV ? "tv" : "movie";
  const puzzleTable = isTV ? "tv_puzzles" : "puzzles";
  const fkField = isTV ? "show_id" : "movie_id";
  const contentTable = isTV ? "tv_shows" : "movies";
  const castTable = isTV ? "tv_show_cast" : "movie_cast";

  const { data: puzzleRow, error: puzzleError } = await supabase
    .from(puzzleTable)
    .select(`id, game_number, ${fkField}, ${contentTable} ( tmdb_id, year, title )`)
    .eq("game_number", gameNumber)
    .maybeSingle();

  if (puzzleError) throw puzzleError;
  const content = puzzleRow?.[contentTable];
  if (!puzzleRow || !content?.tmdb_id) return null;

  const { data: castRows, error: castError } = await supabase
    .from(castTable)
    .select("tmdb_actor_id, actor_name, order_index")
    .eq(fkField, puzzleRow[fkField])
    .order("order_index", { ascending: true });

  if (castError) throw castError;
  if (!castRows?.length) return null;

  // MUST mirror GameBoard.jsx exactly: baseActors = full cast reversed
  // (least-billed first). Built from the FULL cast list -- including any
  // row missing tmdb_actor_id -- BEFORE any filtering, so the shuffle/slice
  // operates on the identical array the frontend used. Filtering (skipping
  // an actor lacking tmdb_actor_id) only happens AFTER selection, during
  // the credit-fetch step below -- never before the shuffle, or Hard Mode
  // could select a different 3-actor subset than the player actually saw.
  const baseActors = [...castRows].reverse();
  const actorSequence = isHardMode
    ? seededShuffle(baseActors, gameNumber).slice(0, HARD_MODE_ACTOR_COUNT)
    : baseActors;

  const actorCredits = await mapWithConcurrency(actorSequence, CREDIT_FETCH_CONCURRENCY, (actor) =>
    actor.tmdb_actor_id ? getActorCredits(actor.tmdb_actor_id, mediaType) : Promise.resolve([])
  );

  const result = buildBotPath({
    actorNames: actorSequence.map((a) => a.actor_name),
    actorCredits,
    answerId: content.tmdb_id,
    yearHint: content.year || null,
  });

  return { ...result, gameNumber, title: content.title };
}

module.exports = { resolveBotPath };
