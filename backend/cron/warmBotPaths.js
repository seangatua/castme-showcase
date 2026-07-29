// cron/warmBotPaths.js — proactively computes today's bot paths (movie + TV,
// normal + Hard Mode) shortly after they'd be available, so the first real
// player to open Bot Replay doesn't eat the cold-cache TMDB-fetch latency.
// Purely a latency optimization: getActorCredits() persists per-actor TMDB
// data in actor_filmography_cache regardless of whether this job runs, so a
// missed/failed run just means the FIRST live request for the day pays the
// cold cost instead of this job absorbing it ahead of time.
const cron = require("node-cron");
const supabase = require("../lib/supabaseClient");
const { resolveBotPath } = require("../lib/botPathResolver");

async function warmOne(table, label) {
  const today = new Date().toISOString().slice(0, 10);
  const { data } = await supabase
    .from(table)
    .select("game_number")
    .eq("puzzle_date", today)
    .maybeSingle();
  if (!data) return;

  const isTV = table === "tv_puzzles";
  const results = await Promise.allSettled([
    resolveBotPath({ gameNumber: data.game_number, isTV, isHardMode: false }),
    resolveBotPath({ gameNumber: data.game_number, isTV, isHardMode: true }),
  ]);
  const failed = results.filter((r) => r.status === "rejected");
  if (failed.length) {
    console.error(
      `[warmBotPaths] ${label} #${data.game_number} had failures:`,
      failed.map((f) => f.reason?.message)
    );
  }
}

function start() {
  cron.schedule("5 0 * * *", async () => {
    try {
      await Promise.allSettled([warmOne("puzzles", "movie"), warmOne("tv_puzzles", "tv")]);
      console.log("[warmBotPaths] Warmed today's bot paths");
    } catch (err) {
      console.error("[warmBotPaths] Cron error:", err);
    }
  });
}

module.exports = { start };
