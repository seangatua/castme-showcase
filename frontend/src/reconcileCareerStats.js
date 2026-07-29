import { getOrCreateAnonId, fetchRemoteStats, applyGameResultOnServer } from "./api";

export async function reconcileCareerStatsIfNeeded() {
  try {
    const anonId = getOrCreateAnonId();
    if (!anonId) return;

    const remote = await fetchRemoteStats("movie");
    if (remote?.is_initialized) {
      const mapped = {
        totalGames: remote.total_games ?? 0,
        wins: remote.wins ?? 0,
        losses: remote.losses ?? 0,
        currentStreak: remote.current_streak ?? 0,
        bestStreak: remote.best_streak ?? 0,
        totalGuessesOnWins: remote.total_guesses_on_wins ?? 0,
        guessDistribution:
          Array.isArray(remote.guess_distribution) && remote.guess_distribution.length === 7
            ? remote.guess_distribution
            : Array(7).fill(0),
      };
      try {
        localStorage.setItem("casted-stats-v1", JSON.stringify(mapped));
      } catch {}
      return;
    }

    const reconciledKey = "casted-reconciled-v1";
    let reconciledSet;
    try {
      reconciledSet = new Set(JSON.parse(localStorage.getItem(reconciledKey) || "[]"));
    } catch {
      reconciledSet = new Set();
    }

    const allKeys = Object.keys(localStorage);
    const puzzleKeys = allKeys.filter((k) => k.startsWith("casted-v2-"));
    for (const key of puzzleKeys) {
      try {
        const parts = key.split("-");
        const gameNumberStr = parts[2];
        const gameNumber = Number(gameNumberStr);
        if (!Number.isFinite(gameNumber)) continue;
        if (reconciledSet.has(gameNumber)) continue;

        const raw = localStorage.getItem(key);
        if (!raw) continue;
        const data = JSON.parse(raw);

        const status = data?.status || "playing";
        if (status === "playing") continue;

        const attemptStates = Array.isArray(data?.attemptStates) ? data.attemptStates : [];
        const guessesUsed = attemptStates.filter((s) => s && s !== "empty").length;
        const result = status === "won" ? "won" : "lost";

        const serverStats = await applyGameResultOnServer(result, guessesUsed, gameNumber, false, "movie");
        if (serverStats) {
          reconciledSet.add(gameNumber);
        }
      } catch (err) {
        console.error("Reconcile: failed for key", key, err);
      }
    }

    try {
      localStorage.setItem(reconciledKey, JSON.stringify(Array.from(reconciledSet)));
    } catch {}

    const refreshed = await fetchRemoteStats("movie");
    if (refreshed?.is_initialized) {
      const mapped = {
        totalGames: refreshed.total_games ?? 0,
        wins: refreshed.wins ?? 0,
        losses: refreshed.losses ?? 0,
        currentStreak: refreshed.current_streak ?? 0,
        bestStreak: refreshed.best_streak ?? 0,
        totalGuessesOnWins: refreshed.total_guesses_on_wins ?? 0,
        guessDistribution:
          Array.isArray(refreshed.guess_distribution) && refreshed.guess_distribution.length === 7
            ? refreshed.guess_distribution
            : Array(7).fill(0),
      };
      try {
        localStorage.setItem("casted-stats-v1", JSON.stringify(mapped));
      } catch {}
    }
  } catch (err) {
    console.error("Reconcile: unexpected error", err);
  }
}
