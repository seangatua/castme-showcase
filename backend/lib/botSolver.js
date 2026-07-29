// lib/botSolver.js — faithful JS port of castme_bot_precompute_db.py's
// build_path()/_reason_for(). Pure/synchronous: takes already-resolved actor
// credit lists (see lib/actorCreditsCache.js for the I/O side) and returns
// the exact reveal shape CastMeBotReplay.jsx expects.
//
// Deliberate deviation from the Python original: Python wraps
// `actor_credits(aid)` per-actor and skips (no reveal emitted) on a hard
// failure. Here, getActorCredits() never throws — a failed TMDB lookup
// degrades to an empty credit list instead. This guarantees exactly one
// reveal per actor in the sequence, which the frontend depends on
// positionally — a bad fetch simply contributes zero candidate hits for
// that reveal step rather than desyncing reveal index from actor index.

// Natural-language join of actor names, capped so a widely-shared ensemble
// cast doesn't run the sentence on forever (e.g. "A, B and 3 more" instead
// of listing every actor in a 6-person cast).
function formatActorList(names, max = 3) {
  const list = (names || []).filter(Boolean);
  if (!list.length) return "";
  const shown = list.slice(0, max);
  const extra = list.length - shown.length;
  const joined = shown.length <= 1 ? shown[0] : `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`;
  return extra > 0 ? `${joined}, and ${extra} more` : joined;
}

function reasonFor(ranked, seen, yearHint) {
  if (!ranked.length) return "No candidates yet.";
  const top = ranked[0];
  if (ranked.length === 1) {
    return `Only ${top.info.title} fits every actor revealed so far — it's in ${formatActorList(top.matchedActors)}'s filmography.`;
  }
  const runner = ranked[1];
  const gap = top.score - runner.score;
  if (top.hits > runner.hits) {
    return `${top.info.title} shares ${formatActorList(top.matchedActors)} with the revealed cast (${top.hits} of ${seen} actors), while ${runner.info.title} only shares ${formatActorList(runner.matchedActors)}.`;
  }
  if (yearHint && top.yearScore > runner.yearScore + 0.02) {
    return `${top.info.title} and ${runner.info.title} share the same cast, but ${top.info.title} (${top.info.year}) is closer to the puzzle's era than ${runner.info.title} (${runner.info.year}).`;
  }
  if (top.info.popularity > runner.info.popularity) {
    return `${top.info.title} and ${runner.info.title} both fit, but ${top.info.title} is the more prominent film, so the bot leans that way.`;
  }
  if (gap < 0.1) {
    return `${top.info.title} barely edges out ${runner.info.title} — nearly identical casts make this a tough call.`;
  }
  return `${top.info.title} is the strongest match so far.`;
}

function buildBotPath({ actorNames, actorCredits, answerId, yearHint = null }) {
  answerId = Number(answerId);
  const pool = new Map(); // mid -> { info, hits }
  let seen = 0;
  const reveals = [];
  let lockedAt = null;

  for (let i = 0; i < actorNames.length; i++) {
    const films = actorCredits[i] || [];
    seen += 1;
    for (const info of films) {
      // pool.setdefault semantics: FIRST actor's info for a movie is kept;
      // hits increments every time any actor's list contains it.
      let entry = pool.get(info.id);
      if (!entry) {
        entry = { info, hits: 0, matchedActors: [] };
        pool.set(info.id, entry);
      }
      entry.hits += 1;
      entry.matchedActors.push(actorNames[i]);
    }

    const ranked = [];
    for (const [mid, c] of pool.entries()) {
      const info = c.info;
      const castScore = c.hits / seen;
      let yearScore = 0;
      if (yearHint && /^\d+$/.test(String(info.year))) {
        yearScore = -Math.abs(parseInt(info.year, 10) - yearHint) / 50;
      }
      const score =
        castScore * 10 + Math.log1p(info.popularity) * 0.15 + Math.log1p(info.voteCount) * 0.10 + yearScore;
      // Snapshot (copy), not a reference -- c.matchedActors on the pool entry
      // keeps growing across later reveals, and past reveals must freeze
      // their "as of this reveal" state rather than retroactively gaining
      // actors that are only revealed in a later step.
      ranked.push({ mid, score, info, hits: c.hits, matchedActors: [...c.matchedActors], yearScore });
    }
    ranked.sort((a, b) => b.score - a.score);

    let rank = null;
    for (let r = 0; r < ranked.length; r++) {
      if (ranked[r].mid === answerId) {
        rank = r + 1;
        break;
      }
    }
    const intersection = ranked.filter((x) => x.hits === seen).length;
    const reason = reasonFor(ranked, seen, yearHint);
    const wouldLock = rank === 1 && i + 1 >= 2;
    if (wouldLock && lockedAt === null) lockedAt = i + 1;

    reveals.push({
      reveal: i + 1,
      actor: actorNames[i],
      candidatesRemaining: ranked.length,
      matchingAllActors: intersection,
      answerRank: rank,
      reason,
      top: ranked.slice(0, 8).map((x) => ({
        title: x.info.title,
        year: x.info.year,
        poster: x.info.poster,
        score: Math.round(x.score * 100) / 100,
        isAnswer: x.mid === answerId,
        matchedActors: x.matchedActors,
      })),
      botGuessHere: wouldLock && lockedAt === i + 1,
    });

    if (wouldLock) break;
  }

  return { solvedInReveals: lockedAt, reveals };
}

module.exports = { buildBotPath, reasonFor };
