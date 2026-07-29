import { useEffect, useMemo, useRef, useState } from "react";
import {
  API_BASE,
  submitConnectionsGuess,
  revealConnectionsAll,
  applyConnectionsResult,
  recordConnectionsArchiveGame,
  fetchConnectionsStats,
  trackEvent,
} from "./api";
import PreviewControlsOverlay from "./PreviewControlsOverlay";

const MAX_MISTAKES = 4;

const TIER_COLORS = {
  yellow: { bg: "rgba(234,179,8,0.18)", border: "rgba(234,179,8,0.6)", text: "#facc15" },
  green: { bg: "rgba(34,197,94,0.18)", border: "rgba(34,197,94,0.6)", text: "#4ade80" },
  blue: { bg: "rgba(59,130,246,0.18)", border: "rgba(59,130,246,0.6)", text: "#60a5fa" },
  purple: { bg: "rgba(168,85,247,0.18)", border: "rgba(168,85,247,0.6)", text: "#c084fc" },
};
function shuffle(arr, seed) {
  // Simple seeded shuffle so a reload without cached state still lands on
  // the same order for the same puzzle, rather than jumping around.
  const a = [...arr];
  let s = seed;
  for (let i = a.length - 1; i > 0; i--) {
    s = (s * 9301 + 49297) % 233280;
    const j = Math.floor((s / 233280) * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Matches GameBoard.jsx's identical countdown formatting/urgency tiers.
function formatTimeFromSeconds(totalSec) {
  if (totalSec <= 0 || !Number.isFinite(totalSec)) return "00:00:00";
  const h = String(Math.floor(totalSec / 3600)).padStart(2, "0");
  const m = String(Math.floor((totalSec % 3600) / 60)).padStart(2, "0");
  const s = String(totalSec % 60).padStart(2, "0");
  return `${h}:${m}:${s}`;
}
function getCountdownClass(sec) {
  if (sec <= 600) return "countdown-urgent-pulse";
  if (sec <= 3600) return "countdown-urgent";
  if (sec <= 21600) return "countdown-warning";
  return "countdown-normal";
}

export default function ConnectionsBoard({
  puzzle,
  isArchiveMode = false,
  isPreviewMode,
  onGameFinished,
  onOpenArchive,
  onSwitchMode,
  hidePreviewBadge,
  setHidePreviewBadge,
  hideHeaderChrome,
  setHideHeaderChrome,
}) {
  const gameNumber = puzzle?.gameNumber;
  // Must match GameBoard's `{prefix}-{gameNumber}-{date}` shape — ArchiveModal's
  // getLocalResults() parses keys by this exact convention to show won/lost
  // badges on the archive calendar.
  const STORAGE_KEY = `casted-connections-v1-${gameNumber}-${puzzle?.date}`;

  const [savedState] = useState(() => {
    if (isArchiveMode || isPreviewMode) return null;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  });

  const order = useMemo(() => {
    if (!puzzle?.actors) return [];
    return shuffle(puzzle.actors, gameNumber || 1);
  }, [puzzle, gameNumber]);

  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [lockedGroups, setLockedGroups] = useState(savedState?.lockedGroups || []);
  const [mistakes, setMistakes] = useState(savedState?.mistakes || 0);
  const [guessHistory, setGuessHistory] = useState(savedState?.guessHistory || []);
  const [status, setStatus] = useState(savedState?.status || "playing");
  const [revealedGroups, setRevealedGroups] = useState(savedState?.revealedGroups || []);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState(null);
  const [shakeTiles, setShakeTiles] = useState(false);
  const [statsRecorded, setStatsRecorded] = useState(status !== "playing");
  const [stats, setStats] = useState(null);
  const [showStatsModal, setShowStatsModal] = useState(false);
  const [animateGuessBars, setAnimateGuessBars] = useState(false);
  const [openGuessBucket, setOpenGuessBucket] = useState(null);
  // Tile ids currently pulsing green/correct before they merge into a solved
  // row — kept separate from lockedGroups so the pulse plays before the
  // tiles actually leave the grid.
  const [pendingCorrect, setPendingCorrect] = useState(null);
  // Exact wrong-guess combos already tried this game, so resubmitting the
  // identical 4 tiles doesn't cost a second mistake. Persisted so a refresh
  // mid-game doesn't forget them.
  const [triedWrongCombos, setTriedWrongCombos] = useState(() => new Set(savedState?.triedWrongCombos || []));
  const [showPreviewControls, setShowPreviewControls] = useState(true);
  const [timeLeftSec, setTimeLeftSec] = useState(null);
  // 0 means "natural order" (matches the deterministic seeded shuffle from
  // load); any other value re-shuffles the still-unsolved tiles for display
  // only — doesn't touch correctness or selection state.
  const [shuffleSeed, setShuffleSeed] = useState(0);

  // A hidden full 16-tile grid that always reflects the puzzle's starting
  // (fully-unsolved) size, so we can reserve that height on the real puzzle
  // area — solving groups then shrinks tiles into solved rows without the
  // page height (and everything below it) jumping around.
  const ghostRef = useRef(null);
  const [reservedHeight, setReservedHeight] = useState(null);

  useEffect(() => {
    if (!ghostRef.current) return;
    const el = ghostRef.current;
    const measure = () => {
      const h = el.offsetHeight;
      if (h > 0) setReservedHeight(h);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [order.length]);

  useEffect(() => {
    if (isPreviewMode) return;
    fetchConnectionsStats().then(setStats).catch(() => setStats(null));
  }, [isPreviewMode]);

  // Matches GameBoard.jsx's identical "grow from 0% on open" bar animation.
  useEffect(() => {
    if (showStatsModal) {
      setAnimateGuessBars(false);
      const timeout = setTimeout(() => setAnimateGuessBars(true), 400);
      return () => clearTimeout(timeout);
    }
    setAnimateGuessBars(false);
  }, [showStatsModal]);

  // Countdown to next local midnight, matching GameBoard.jsx's identical timer.
  useEffect(() => {
    if (status === "playing") {
      setTimeLeftSec(null);
      return;
    }
    function updateTimeLeft() {
      const now = new Date();
      const nextMidnight = new Date(now);
      nextMidnight.setHours(24, 0, 0, 0);
      const ms = nextMidnight - now;
      setTimeLeftSec(Math.max(0, Math.floor(ms / 1000)));
    }
    updateTimeLeft();
    const id = setInterval(updateTimeLeft, 1000);
    return () => clearInterval(id);
  }, [status]);

  useEffect(() => {
    if (status === "playing" || timeLeftSec === null) return;
    if (timeLeftSec <= 0) window.location.reload();
  }, [status, timeLeftSec]);

  useEffect(() => {
    // Preview mode shares the exact same STORAGE_KEY as real gameplay — admin
    // debug actions (Force win/loss, Simulate correct/wrong) must never
    // overwrite a real player's saved game with fabricated state.
    if (isArchiveMode || isPreviewMode) return;
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          lockedGroups, mistakes, guessHistory, status, revealedGroups,
          triedWrongCombos: [...triedWrongCombos],
        })
      );
    } catch {}
  }, [STORAGE_KEY, isArchiveMode, isPreviewMode, lockedGroups, mistakes, guessHistory, status, revealedGroups, triedWrongCombos]);

  const lockedTileIds = new Set(lockedGroups.flatMap((g) => g.actors.map((a) => a.tmdbActorId)));
  const unsolvedInOrder = order.filter((a) => !lockedTileIds.has(a.tmdbActorId));
  const remaining = shuffleSeed ? shuffle(unsolvedInOrder, shuffleSeed) : unsolvedInOrder;

  function handleShuffle() {
    setShuffleSeed(Math.floor(Math.random() * 1_000_000) + 1);
  }

  function handleDeselectAll() {
    setSelectedIds(new Set());
  }

  function toggleTile(actor) {
    if (status !== "playing" || submitting || pendingCorrect) return;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(actor.tmdbActorId)) {
        next.delete(actor.tmdbActorId);
      } else if (next.size < 4) {
        next.add(actor.tmdbActorId);
      }
      return next;
    });
  }

  async function finishGame(result, finalMistakes) {
    if (statsRecorded) return;
    setStatsRecorded(true);
    if (!isPreviewMode) onGameFinished?.(result);
    if (isArchiveMode) {
      recordConnectionsArchiveGame({ gameNumber, puzzleDate: puzzle?.date, result, mistakes: finalMistakes });
      return;
    }
    if (isPreviewMode) return;
    trackEvent(result === "won" ? "solved" : "failed", {
      gameNumber,
      meta: { gameType: "connections", mistakes: finalMistakes },
    });
    const solveOrder = lockedGroups.map((g) => g.tier);
    const updated = await applyConnectionsResult({ result, mistakes: finalMistakes, gameNumber, solveOrder });
    if (updated) setStats(updated);
  }

  async function handleSubmit() {
    if (selectedIds.size !== 4 || submitting || status !== "playing" || pendingCorrect) return;

    const tmdbActorIds = [...selectedIds];
    const comboKey = [...tmdbActorIds].sort((a, b) => a - b).join(",");

    // Already tried this exact 4 and got it wrong — don't charge a second
    // mistake for repeating it, just remind them.
    if (triedWrongCombos.has(comboKey)) {
      setShakeTiles(true);
      setTimeout(() => setShakeTiles(false), 400);
      setMessage("Already tried that");
      setTimeout(() => setMessage(null), 1500);
      return;
    }

    setSubmitting(true);
    setMessage(null);
    try {
      const res = await submitConnectionsGuess({ gameNumber, tmdbActorIds });
      setGuessHistory((prev) => [...prev, { tileIds: tmdbActorIds, correct: res.correct, oneAway: res.oneAway, tiers: res.tiers }]);

      if (!isPreviewMode && !isArchiveMode) {
        trackEvent("guess", {
          gameNumber,
          meta: {
            gameType: "connections",
            correct: res.correct,
            oneAway: !!res.oneAway,
            guessNumber: guessHistory.length + 1,
          },
        });
      }

      if (res.correct) {
        const group = {
          tier: res.tier,
          movieId: res.movieId,
          movieTitle: res.movieTitle,
          movieYear: res.movieYear,
          posterUrl: res.posterUrl,
          actors: tmdbActorIds.map((id) => ({
            tmdbActorId: id,
            name: order.find((a) => a.tmdbActorId === id)?.name,
            characterName: res.characterNames?.[id],
          })),
        };
        // Pulse the 4 correct tiles first, then merge them into a solved
        // row — rather than an instant snap from grid to row.
        setPendingCorrect({ ids: new Set(tmdbActorIds), tier: res.tier });
        setTimeout(() => {
          const nextLocked = [...lockedGroups, group];
          setLockedGroups(nextLocked);
          setSelectedIds(new Set());
          setPendingCorrect(null);
          if (nextLocked.length === 4) {
            setStatus("won");
            finishGame("won", mistakes);
          }
        }, 650);
      } else {
        setTriedWrongCombos((prev) => new Set(prev).add(comboKey));
        setShakeTiles(true);
        setTimeout(() => setShakeTiles(false), 400);
        setMessage(res.oneAway ? "One away…" : null);
        setTimeout(() => setMessage(null), 1500);
        const nextMistakes = mistakes + 1;
        setMistakes(nextMistakes);
        // Keep the wrong guess selected/illuminated — tweak-and-resubmit,
        // like the real thing, instead of starting over from a blank grid.
        if (nextMistakes >= MAX_MISTAKES) {
          setStatus("lost");
          const solvedMovieIds = lockedGroups.map((g) => g.movieId);
          const reveal = await revealConnectionsAll({ gameNumber, solvedMovieIds }).catch(() => null);
          if (reveal?.groups) setRevealedGroups(reveal.groups);
          finishGame("lost", nextMistakes);
        }
      }
    } finally {
      setSubmitting(false);
    }
  }

  // Must match TIER_HEX's key order in backend/routes/og.js.
  const TIER_DIGIT = { yellow: 1, green: 2, blue: 3, purple: 4 };

  function generateShareCode() {
    const digits = guessHistory
      .map((g) => g.tileIds.map((id) => TIER_DIGIT[g.tiers[id]] || 0).join(""))
      .join("");
    const outcome = status === "won" ? 1 : 0;
    const solvedCount = lockedGroups.length;
    return `cx-${gameNumber}-${outcome}-${mistakes}-${solvedCount}-${digits}`;
  }

  async function handleShareResult() {
    const code = generateShareCode();
    const shareUrl = `https://castme.wtf/s/${code}`;
    // API_BASE, not window.location.origin -- see GameBoard.jsx's identical
    // fix: in local/LAN dev the frontend and backend are different origins,
    // and hitting the frontend's own origin 404s to its SPA fallback (real
    // HTML, status 200) rather than a real PNG.
    const imageUrl = `${API_BASE}/api/og/${code}.png`;

    const hook = status === "won"
      ? mistakes === 0
        ? `Flawless Connections. Zero mistakes. 🧩`
        : `Got all 4 groups with ${mistakes} mistake${mistakes === 1 ? "" : "s"}.`
      : `Couldn't crack today's Connections 💀`;

    // 1) native share with image file
    try {
      const response = await fetch(imageUrl);
      if (response.ok) {
        const blob = await response.blob();
        const file = new File([blob], `castme-connections-${gameNumber}.png`, { type: blob.type || "image/png" });

        if (navigator.canShare && navigator.canShare({ files: [file] })) {
          try {
            await navigator.share({
              files: [file],
              title: `CastMe Connections #${gameNumber} 🧩`,
              text: `${hook}\nhttps://castme.wtf`,
            });
            if (!isPreviewMode && !isArchiveMode) trackEvent("share_native", { gameNumber, meta: { gameType: "connections" } });
            return;
          } catch (shareErr) {
            if (shareErr?.name === "AbortError") return;
          }
        }

        if (navigator.clipboard && navigator.clipboard.write) {
          try {
            const clipboardItemInput = new ClipboardItem({ [blob.type || "image/png"]: blob });
            await navigator.clipboard.write([clipboardItemInput]);
            setMessage("Copied to clipboard!");
            setTimeout(() => setMessage(null), 1500);
            if (!isPreviewMode && !isArchiveMode) trackEvent("share_clipboard_image", { gameNumber, meta: { gameType: "connections" } });
            return;
          } catch {
            // fall through to text
          }
        }
      }
    } catch {
      // image fetch failed — fall through to text
    }

    // 2) text fallback
    const text = `CastMe Connections #${gameNumber} 🧩\n${hook}\n${shareUrl}`;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        setMessage("Copied to clipboard!");
        setTimeout(() => setMessage(null), 1500);
        if (!isPreviewMode && !isArchiveMode) trackEvent("share_clipboard", { gameNumber, meta: { gameType: "connections" } });
        return;
      }
    } catch {
      // last resort
    }
    window.prompt("Copy your result:", text);
  }

  function handleShareToTwitter() {
    const code = generateShareCode();
    const shareUrl = `https://castme.wtf/s/${code}`;
    const text = `CastMe Connections #${gameNumber} 🧩`;
    const intentUrl = `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(shareUrl)}`;
    window.open(intentUrl, "_blank", "noopener,noreferrer");
    if (!isPreviewMode && !isArchiveMode) trackEvent("share_twitter", { gameNumber, meta: { gameType: "connections" } });
  }

  // --- Admin preview-only helpers ---
  // The admin preview fetch enriches each actor with tier/movieId/movieTitle/
  // movieYear/posterUrl (the public route never does), so these can simulate
  // outcomes locally without a real guess round-trip — mirrors how the
  // movie/TV preview already knows the full answer up front.
  function groupsByTier(actorList) {
    const byTier = {};
    for (const a of actorList) {
      if (!a.tier) continue;
      byTier[a.tier] = byTier[a.tier] || {
        tier: a.tier,
        movieId: a.movieId,
        movieTitle: a.movieTitle,
        movieYear: a.movieYear,
        posterUrl: a.posterUrl,
        actors: [],
      };
      byTier[a.tier].actors.push({ tmdbActorId: a.tmdbActorId, name: a.name, characterName: a.characterName });
    }
    return byTier;
  }

  function previewReset() {
    setSelectedIds(new Set());
    setLockedGroups([]);
    setMistakes(0);
    setGuessHistory([]);
    setStatus("playing");
    setRevealedGroups([]);
    setTriedWrongCombos(new Set());
    setPendingCorrect(null);
    setStatsRecorded(false);
    setMessage(null);
    try { localStorage.removeItem(STORAGE_KEY); } catch {}
  }

  function previewSimulateCorrect() {
    if (status !== "playing" || pendingCorrect) return;
    const solvedTiers = new Set(lockedGroups.map((g) => g.tier));
    const byTier = groupsByTier(order.filter((a) => !solvedTiers.has(a.tier)));
    const next = Object.values(byTier)[0];
    if (!next) return;
    const tmdbActorIds = next.actors.map((a) => a.tmdbActorId);
    setGuessHistory((prev) => [...prev, {
      tileIds: tmdbActorIds,
      correct: true,
      oneAway: false,
      tiers: Object.fromEntries(tmdbActorIds.map((id) => [id, next.tier])),
    }]);
    setPendingCorrect({ ids: new Set(tmdbActorIds), tier: next.tier });
    setTimeout(() => {
      const nextLocked = [...lockedGroups, next];
      setLockedGroups(nextLocked);
      setSelectedIds(new Set());
      setPendingCorrect(null);
      if (nextLocked.length === 4) setStatus("won");
    }, 650);
  }

  function previewSimulateWrong() {
    if (status !== "playing") return;
    const solvedTiers = new Set(lockedGroups.map((g) => g.tier));
    const byTier = groupsByTier(remaining.filter((a) => !solvedTiers.has(a.tier)));
    const tierKeys = Object.keys(byTier);
    let combo;
    if (tierKeys.length >= 2 && byTier[tierKeys[0]].actors.length >= 3) {
      combo = [...byTier[tierKeys[0]].actors.slice(0, 3), byTier[tierKeys[1]].actors[0]];
    } else {
      combo = remaining.slice(0, 4);
    }
    const tmdbActorIds = combo.map((a) => a.tmdbActorId);
    const tierByActor = Object.fromEntries(remaining.map((a) => [a.tmdbActorId, a.tier]));
    const tiers = Object.fromEntries(tmdbActorIds.map((id) => [id, tierByActor[id] || null]));
    const counts = {};
    tmdbActorIds.forEach((id) => { const t = tiers[id]; counts[t] = (counts[t] || 0) + 1; });
    const oneAway = Object.values(counts).includes(3);

    setGuessHistory((prev) => [...prev, { tileIds: tmdbActorIds, correct: false, oneAway, tiers }]);
    setSelectedIds(new Set(tmdbActorIds));
    setShakeTiles(true);
    setTimeout(() => setShakeTiles(false), 400);
    setMessage(oneAway ? "One away…" : null);
    setTimeout(() => setMessage(null), 1500);
    const nextMistakes = mistakes + 1;
    setMistakes(nextMistakes);
    if (nextMistakes >= MAX_MISTAKES) {
      setStatus("lost");
      setRevealedGroups(Object.values(groupsByTier(order.filter((a) => !solvedTiers.has(a.tier)))));
    }
  }

  function previewForceWin() {
    setPendingCorrect(null);
    setLockedGroups(Object.values(groupsByTier(order)));
    setStatus("won");
  }

  function previewForceLoss() {
    const solvedTiers = new Set(lockedGroups.map((g) => g.tier));
    setPendingCorrect(null);
    setMistakes(MAX_MISTAKES);
    setStatus("lost");
    setRevealedGroups(Object.values(groupsByTier(order.filter((a) => !solvedTiers.has(a.tier)))));
  }

  if (!puzzle) return null;

  return (
    <div className="connections-board">
      {isPreviewMode && showPreviewControls && (
        <PreviewControlsOverlay
          hidePreviewBadge={hidePreviewBadge}
          setHidePreviewBadge={setHidePreviewBadge}
          hideHeaderChrome={hideHeaderChrome}
          setHideHeaderChrome={setHideHeaderChrome}
          onReset={previewReset}
          onWrong={previewSimulateWrong}
          onCorrect={previewSimulateCorrect}
          onForceWin={previewForceWin}
          onForceLoss={previewForceLoss}
          onHideControls={() => setShowPreviewControls(false)}
        />
      )}

      {isPreviewMode && !showPreviewControls && (
        <button
          type="button"
          className="preview-reopen"
          onClick={() => setShowPreviewControls(true)}
          aria-label="Show preview controls"
          title="Show preview controls"
        >
          ⋯
        </button>
      )}
      {puzzle.gameType && (
        <div className="connections-content-badge">
          {puzzle.gameType === "tv" ? "TV Shows" : "Movies"}
        </div>
      )}

      <div className="connections-mistakes">
        <span>Mistakes</span>
        <div className="connections-mistake-dots">
          {Array.from({ length: MAX_MISTAKES }).map((_, i) => (
            <span key={i} className={`connections-mistake-dot ${i < mistakes ? "used" : ""}`} />
          ))}
        </div>
      </div>

      <div
        className="connections-puzzle-area"
        style={reservedHeight && status === "playing" ? { minHeight: `${reservedHeight}px` } : undefined}
      >
        {lockedGroups.map((g) => {
          const c = TIER_COLORS[g.tier];
          return (
            <div key={g.movieId} className="connections-solved-row" style={{ background: c.bg, borderColor: c.border }}>
              <div className="connections-solved-title" style={{ color: c.text }}>{g.movieTitle}</div>
              <div className="connections-solved-actors">{g.actors.map((a) => a.name).join(", ")}</div>
            </div>
          );
        })}

        {status === "playing" && (
          <div className={`connections-grid ${shakeTiles ? "shake" : ""}`}>
            {remaining.map((actor) => {
              const isPulsing = pendingCorrect?.ids.has(actor.tmdbActorId);
              const pulseColor = isPulsing ? TIER_COLORS[pendingCorrect.tier] : null;
              return (
                <button
                  key={actor.tmdbActorId}
                  type="button"
                  className={`connections-tile ${selectedIds.has(actor.tmdbActorId) ? "selected" : ""} ${isPulsing ? "correct-pulse" : ""}`}
                  style={isPulsing ? { background: pulseColor.bg, borderColor: pulseColor.border } : undefined}
                  onClick={() => toggleTile(actor)}
                >
                  <div className="connections-tile-photo">
                    {actor.profileUrl ? (
                      <img src={actor.profileUrl} alt={actor.name} loading="lazy" />
                    ) : (
                      <span>{actor.name?.[0] || "?"}</span>
                    )}
                  </div>
                  <span className="connections-tile-name">{actor.name}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Hidden full 16-tile grid, always at the puzzle's starting size —
            used purely to measure how tall the fully-unsolved board is, so
            that height can be reserved above and solving groups doesn't
            shrink the page. */}
        <div className="connections-grid connections-grid-ghost" ref={ghostRef} aria-hidden="true">
          {order.map((actor) => (
            <div key={actor.tmdbActorId} className="connections-tile">
              <div className="connections-tile-photo" />
              <span className="connections-tile-name">{actor.name}</span>
            </div>
          ))}
        </div>
      </div>

      {status === "playing" && (
        <>
          <div className={"connections-toast" + (message ? " connections-toast-visible" : "")}>
            {message || " "}
          </div>

          <div className="connections-action-row">
            <button
              type="button"
              className="connections-shuffle-btn"
              onClick={handleShuffle}
              disabled={submitting}
              aria-label="Shuffle tiles"
              title="Shuffle tiles"
            >
              Shuffle
            </button>
            <button
              type="button"
              className="connections-shuffle-btn"
              onClick={handleDeselectAll}
              disabled={submitting || selectedIds.size === 0}
              aria-label="Deselect all"
              title="Deselect all"
            >
              Deselect all
            </button>
            <button
              type="button"
              className="connections-submit-btn connections-submit-btn-compact"
              disabled={selectedIds.size !== 4 || submitting}
              onClick={handleSubmit}
            >
              {submitting ? "Checking…" : "Submit"}
            </button>
          </div>
        </>
      )}

      {status !== "playing" && (
        <div className="connections-result">
          {revealedGroups.map((g) => {
            const c = TIER_COLORS[g.tier];
            return (
              <div key={g.movieId} className="connections-solved-row" style={{ background: c.bg, borderColor: c.border }}>
                <div className="connections-solved-title" style={{ color: c.text }}>{g.movieTitle}</div>
                <div className="connections-solved-actors">{g.actors.map((a) => a.name).join(", ")}</div>
              </div>
            );
          })}

          <div className="connections-result-message">
            {status === "won"
              ? `Solved it in ${mistakes} mistake${mistakes === 1 ? "" : "s"}!`
              : "Didn't get it today — here's today's answer."}
          </div>

          <button type="button" className="connections-submit-btn" onClick={handleShareResult}>
            Share result
          </button>

          <button type="button" className="share-twitter-btn" onClick={handleShareToTwitter}>
            Share to X
          </button>

          {!isArchiveMode && (
            <button
              type="button"
              onClick={() => onOpenArchive?.()}
              style={{
                width: "100%",
                padding: "14px",
                borderRadius: "12px",
                background: "linear-gradient(135deg, rgba(251,191,36,0.16), rgba(251,191,36,0.05))",
                color: "#fbbf24",
                border: "1.5px solid rgba(251,191,36,0.45)",
                fontWeight: "700",
                fontSize: "1rem",
                cursor: "pointer",
                letterSpacing: "0.02em",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: "2px",
              }}
            >
              <span style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="1" y="2" width="14" height="13" rx="2"/>
                  <line x1="1" y1="6" x2="15" y2="6"/>
                  <line x1="5" y1="1" x2="5" y2="4"/>
                  <line x1="11" y1="1" x2="11" y2="4"/>
                </svg>
                Play the Connections archive
              </span>
              <span style={{ fontSize: "0.72rem", fontWeight: "500", opacity: 0.75, letterSpacing: "normal" }}>
                Play past puzzles you missed
              </span>
            </button>
          )}

          {!isArchiveMode && (
            <section className="daily-stats-card">
              <h3>Today&apos;s stats</h3>
              <p>
                {status === "won"
                  ? `Solved with ${mistakes} mistake${mistakes === 1 ? "" : "s"}.`
                  : "Missed today's puzzle."}
              </p>
              <button className="stats-button" type="button" onClick={() => setShowStatsModal(true)}>
                View career stats
              </button>
            </section>
          )}

          {!isArchiveMode && timeLeftSec !== null && (
            <section className="countdown-card">
              <span>Next puzzle in</span>
              <span className={"countdown-time " + getCountdownClass(timeLeftSec)}>
                {formatTimeFromSeconds(timeLeftSec)}
              </span>
              <p className="countdown-message">
                {status === "won" ? "Come back tomorrow to continue your streak" : "Try again tomorrow"}
              </p>
            </section>
          )}

          {!isArchiveMode && onSwitchMode && (
            <button type="button" className="secondary-nav-btn" onClick={() => onSwitchMode()}>
              ← Back to hub
            </button>
          )}
        </div>
      )}

      {showStatsModal && stats && (
        <div
          style={{
            position: "fixed", inset: 0, zIndex: 999,
            background: "rgba(0,0,0,0.75)",
            display: "flex", alignItems: "center", justifyContent: "center",
            padding: "24px",
          }}
          onClick={() => setShowStatsModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: "#0f172a",
              border: "1.5px solid rgba(99,102,241,0.5)",
              borderRadius: "20px",
              padding: "24px 20px",
              width: "min(360px, 92vw)",
              display: "flex", flexDirection: "column", gap: "14px",
            }}
          >
            <div style={{ fontWeight: 800, fontSize: "1.05rem", textAlign: "center" }}>Connections stats</div>

            <div className="stats-stack">
              <div className="stat-card">
                <span className="stat-label">Played</span>
                <span className="stat-value">{stats.total_games}</span>
              </div>
              <div className="stat-card">
                <span className="stat-label">Win rate</span>
                <span className="stat-value">
                  {stats.total_games > 0 ? `${Math.round((stats.wins / stats.total_games) * 100)}%` : "—"}
                </span>
              </div>
              <div className="stat-card">
                <span className="stat-label">Current streak</span>
                <span className="stat-value">{stats.current_streak}</span>
              </div>
              <div className="stat-card">
                <span className="stat-label">Best streak</span>
                <span className="stat-value">{stats.best_streak}</span>
              </div>
            </div>

            <div className="guess-distribution">
              <h3 className="guess-distribution-title">Mistakes per solve</h3>
              <div className="guess-dist-center">
                <div className="guess-dist-vertical">
                  {["0", "1", "2", "3", "X"].map((label, idx) => {
                    const dist = stats.mistake_distribution || [0, 0, 0, 0, 0];
                    const value = dist[idx] || 0;
                    const max = Math.max(...dist, 1);
                    if (value === 0) return null;
                    const heightPercent = 25 + (value / max) * 75;
                    const totalGamesForBars = stats.total_games || 0;
                    const percentLabel = totalGamesForBars > 0 ? Math.round((value / totalGamesForBars) * 100) : 0;
                    const isLossBucket = label === "X";
                    const isOpen = openGuessBucket === idx;
                    return (
                      <div key={label} className="guess-dist-column">
                        <div
                          className={"guess-dist-bar-vertical" + (isOpen ? " guess-dist-bar-vertical-active" : "")}
                          onMouseEnter={() => {
                            if (typeof window !== "undefined" && window.matchMedia("(hover: hover)").matches) {
                              setOpenGuessBucket(idx);
                            }
                          }}
                          onMouseLeave={() => {
                            if (typeof window !== "undefined" && window.matchMedia("(hover: hover)").matches) {
                              setOpenGuessBucket((current) => (current === idx ? null : current));
                            }
                          }}
                          onClick={(e) => {
                            e.stopPropagation();
                            setOpenGuessBucket((current) => (current === idx ? null : idx));
                          }}
                        >
                          <div
                            className={"guess-dist-bar-fill-vertical" + (isOpen ? " guess-dist-bar-fill-vertical-active" : "")}
                            style={{ height: animateGuessBars ? `${heightPercent}%` : "0%" }}
                          />
                          {isOpen && (
                            <div className="guess-dist-tooltip">
                              <div className="guess-dist-tooltip-main">
                                {value} {isLossBucket ? `loss${value === 1 ? "" : "es"}` : `win${value === 1 ? "" : "s"}`}
                              </div>
                              <div className="guess-dist-tooltip-sub">
                                {percentLabel}% of games
                              </div>
                            </div>
                          )}
                        </div>
                        <span className="guess-dist-label">{label}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            <button type="button" className="connections-submit-btn" onClick={() => setShowStatsModal(false)}>
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
