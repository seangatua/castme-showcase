import { useState, useEffect, useRef, useTransition } from "react";
import {
  API_BASE,
  applyGameResultOnServer,
  fetchBotPath,
  fetchPercentile,
  fetchRemoteStats,
  fetchStatsDepth,
  fetchTodayDistribution,
  recordArchiveGame,
  revealActor,
  searchMovies,
  searchShows,
  submitGuess,
  trackEvent,
} from "./api";
import { BOT_REPLAY_TV_ENABLED, MILESTONE_BADGES } from "./gameConstants";
import { cleanCharacter, seededShuffle } from "./gameHelpers";
import GuessLog from "./GuessLog";
import CastMeBotReplay from "./CastMeBotReplay";
import "./CastMeBotReplay.css";
import PreviewControlsOverlay from "./PreviewControlsOverlay";

export default function GameBoard({ puzzle, isArchiveMode = false, isWelcomeMode = false, isPreviewMode, isHardMode = false, storagePrefix = "casted-v2", onGameFinished, onArchiveAccess, onOpenArchive, onSwitchMode, onPremium, onRequestPremium, onFirstGuess, onStreakConfirmed, hidePreviewBadge, setHidePreviewBadge, hideHeaderChrome, setHideHeaderChrome, isPremium = false }) {
  const baseActors = [...(puzzle.actors || [])].reverse();
  const actors = isHardMode
    ? seededShuffle(baseActors, puzzle.gameNumber).slice(0, 3)
    : baseActors;
  const TOTAL_GUESSES = isHardMode ? 3 : 6;

  const STORAGE_KEY = `${storagePrefix}-${puzzle.gameNumber}-${puzzle.date}`;
  // Preview mode shares the exact same STORAGE_KEY as real gameplay (same
  // prefix/gameNumber/date) — without this, admin debug actions like "Force
  // loss" or "Toggle answer card" (which only flip `status`, not
  // attemptStates/guessesLeft) silently overwrite the real player's saved
  // game with a fabricated result if preview mode is ever pointed at today's
  // actual puzzle.
  const DISABLE_CACHE = isArchiveMode || isPreviewMode;

  // Read any cached game synchronously so the very first render already
  // reflects a finished game (poster, revealed cast, correct tiles) instead
  // of flashing the fresh/unsolved state for a frame before a useEffect
  // corrects it — that flash is what made tab-switching feel herky-jerky.
  function readCachedGame() {
    if (DISABLE_CACHE) return null;
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (!saved) return null;
      const data = JSON.parse(saved);
      if (!data || !Array.isArray(data.attemptStates)) return null;
      return data;
    } catch {
      return null;
    }
  }

  const [revealedCount, setRevealedCount] = useState(() => readCachedGame()?.revealedCount ?? 1);
  const [guess, setGuess] = useState("");
  const [status, setStatus] = useState(() => readCachedGame()?.status ?? "playing");
  const [guessesLeft, setGuessesLeft] = useState(() => readCachedGame()?.guessesLeft ?? TOTAL_GUESSES);
  const [suggestions, setSuggestions] = useState([]);
  const [suggestionsLoading, setSuggestionsLoading] = useState(false);
  const [repeatGuessMessage, setRepeatGuessMessage] = useState("");
  const [suggestionsUp, setSuggestionsUp] = useState(false);
  const inputWrapperRef = useRef(null);
  const debounceRef = useRef(null);
  const cacheRef = useRef({});
  const [restoredFromCache, setRestoredFromCache] = useState(() => {
    const cached = readCachedGame();
    return !!(cached && cached.status && cached.status !== "playing");
  });

  const isTV = storagePrefix === "casted-tv-v2";

  const [flashState, setFlashState] = useState(null);
  const [showWrongX, setShowWrongX] = useState(false);
  const [showCorrectCheck, setShowCorrectCheck] = useState(false);
  const [showPoster, setShowPoster] = useState(() => {
    const cached = readCachedGame();
    return !!(cached && cached.status && cached.status !== "playing");
  });
  const [showSkipGhost, setShowSkipGhost] = useState(false);

  const [selectedMovie, setSelectedMovie] = useState(null);
  const [guessedTitles, setGuessedTitles] = useState(() => {
    const cached = readCachedGame();
    return Array.isArray(cached?.guessedTitles) ? cached.guessedTitles : [];
  });

  const [showCopyToast, setShowCopyToast] = useState(false);

  const [showBotReplay, setShowBotReplay] = useState(false);
  const [botPath, setBotPath] = useState(null);
  const [botPathLoading, setBotPathLoading] = useState(false);

  const [attemptStates, setAttemptStates] = useState(() => {
    const cached = readCachedGame();
    if (Array.isArray(cached?.attemptStates)) {
      return cached.attemptStates.map((s) => (s === "skipped" ? "skip" : s));
    }
    return Array(TOTAL_GUESSES).fill("empty");
  });
  const [attemptDetails, setAttemptDetails] = useState(() => {
    const cached = readCachedGame();
    return Array.isArray(cached?.attemptDetails) ? cached.attemptDetails : Array(TOTAL_GUESSES).fill(null);
  });
  const sharedActorNames = new Set();
  for (const d of attemptDetails) {
    for (const a of (d?.sharedActors || [])) {
      const name = a?.name ?? a;
      if (name) sharedActorNames.add(String(name).trim().toLowerCase());
    }
  }
  const [openAttemptIndex, setOpenAttemptIndex] = useState(null);
  const [attemptRowEffect, setAttemptRowEffect] = useState(null);
  const [attemptMessage, setAttemptMessage] = useState("");
  const inputRef = useRef(null);

  const [timeLeftSec, setTimeLeftSec] = useState(null);
  useEffect(() => {
    setGuessesLeft(TOTAL_GUESSES);
    setAttemptStates(Array(TOTAL_GUESSES).fill("empty"));
    setAttemptDetails(Array(TOTAL_GUESSES).fill(null));
    setRevealedCount(1);
  }, [isHardMode]);
    // GameBoard preview helper functions
    const [showPreviewControls, setShowPreviewControls] = useState(true);
    const previewRevealNextActor = () => {
      setRevealedCount((prev) => Math.min(actors.length, prev + 1));
      setAttemptRowEffect("skip");
      setTimeout(() => setAttemptRowEffect(null), 1000);
    };

  const previewResetBoard = () => {
    setRevealedCount(1);
    setGuess("");
    setStatus("playing");
    setGuessesLeft(TOTAL_GUESSES);
    setSuggestions([]);
    setSuggestionsLoading(false); // reset loading state too
    setSelectedMovie(null);
    setGuessedTitles([]);
    setAttemptStates(Array(TOTAL_GUESSES).fill("empty"));
    setAttemptDetails(Array(TOTAL_GUESSES).fill(null));
    setAttemptMessage("");
    setFlashState(null);
    setShowWrongX(false);
    setShowCorrectCheck(false);
    setShowPoster(false);
    setShowPostGameExtras(false);
    setShowStatsModal(false);
    setStatsRecorded(false);
  };

  const previewJumpToPoster = () => {
    setStatus("won");
    setRevealedCount(actors.length);
    setShowPoster(true);
    setShowPostGameExtras(true);
  };

  const previewToggleAnswerCard = () => {
    if (status === "playing") {
      setStatus("lost");
      setShowPoster(true);
      setShowPostGameExtras(true);
    } else {
      setStatus("playing");
      setShowPoster(false);
      setShowPostGameExtras(false);
    }
  };

  const previewSimulateSkip = () => {
    if (status !== "playing" || guessesLeft <= 0) return;
    const idx = attemptStates.findIndex((s) => s === "empty");
    if (idx === -1) return;
    setAttemptStates((prev) => {
      const next = [...prev];
      next[idx] = "skip";
      return next;
    });
    setAttemptDetails((prev) => {
      const next = [...prev];
      next[idx] = { type: "skip" };
      return next;
    });
    setGuessesLeft((prev) => prev - 1);
    setRevealedCount((prev) => Math.min(actors.length, prev + 1));
    setAttemptRowEffect("skip");
    setTimeout(() => setAttemptRowEffect(null), 1000);
    if (guessesLeft - 1 <= 0) {
      setAttemptMessage(pick(["Unlucky", "Almost", "Tough One"]));
      setTimeout(() => setAttemptMessage(""), 3500);
      setTimeout(() => {
        setStatus("lost");
      }, 2500);
    }
  };

  const previewSimulateWrong = () => {
    if (status !== "playing" || guessesLeft <= 0) return;
    const idx = attemptStates.findIndex((s) => s === "empty");
    if (idx === -1) return;
    setAttemptStates((prev) => {
      const next = [...prev];
      next[idx] = "wrong";
      return next;
    });
    setAttemptDetails((prev) => {
      const next = [...prev];
      next[idx] = { type: "guess", guess: "Wrong guess" };
      return next;
    });
    setGuessesLeft((prev) => prev - 1);
    setRevealedCount((prev) => Math.min(actors.length, prev + 1));
    setFlashState("wrong");
    setShowWrongX(true);
    setTimeout(() => { setFlashState(null); setShowWrongX(false); }, 400);
    setAttemptRowEffect("fail");
    setTimeout(() => setAttemptRowEffect(null), 1000);
    if (guessesLeft - 1 <= 0) {
      setStatus("lost");
      setShowPoster(true);
      setShowPostGameExtras(true);
    }
  };

  const previewSimulateCorrect = () => {
    if (status !== "playing") return;
    const idx = attemptStates.findIndex((s) => s === "empty");
    if (idx === -1) return;
    const used = idx + 1;
    setAttemptStates((prev) => {
      const next = [...prev];
      next[idx] = "correct";
      return next;
    });
    setAttemptDetails((prev) => {
      const next = [...prev];
      next[idx] = { type: "guess", guess: puzzle.movie.title };
      return next;
    });
    setAttemptMessage(used === 1 ? "Wizard" : used <= 3 ? "Certified" : "Nice");
    setFlashState("correct");
    setShowCorrectCheck(true);
    setTimeout(() => {
      setAttemptRowEffect(null);
      setAttemptMessage("");
      setFlashState(null);
      setShowCorrectCheck(false);
      setRevealedCount(actors.length);
      setStatus("won");
      setSuggestions([]);
      setSelectedMovie(null);
      setShowPoster(true);
      //setShowPostGameExtras(true);
    }, 3500);

    setTimeout(() => setAttemptMessage(""), 6500);
  };

  const previewForceWin = () => {
    if (status === "playing") {
      setAttemptStates((prev) => {
        const next = [...prev];
        const idx = next.findIndex((s) => s === "empty");
        if (idx !== -1) next[idx] = "correct";
        return next;
      });
    }
    setStatus("won");
    setRevealedCount(actors.length);
    setShowPoster(true);
    setShowPostGameExtras(true);
  };

  const previewForceLoss = () => {
    if (status === "playing") {
      setAttemptStates((prev) => prev.map((s) => (s === "empty" ? "wrong" : s)));
      setGuessesLeft(0);
    }
    setStatus("lost");
    setRevealedCount(actors.length);
    setShowPoster(true);
    setShowPostGameExtras(true);
  };

  const normalizedGuess = normalize(guess);

  const hasExactSuggestionMatch = suggestions.some(
    (s) => normalize(s.title) === normalizedGuess
  );

  const hasExactSelectedMatch =
    selectedMovie && normalize(selectedMovie.title) === normalizedGuess;

  const shouldShowSuggestions =
    !hasExactSelectedMatch &&
    (suggestionsLoading || suggestions.length > 0 || normalizedGuess.length >= 3);


  const STATS_KEY = isTV ? "casted-tv-stats-v1" : "casted-stats-v1";
  const [stats, setStats] = useState({
    totalGames: 0,
    wins: 0,
    losses: 0,
    currentStreak: 0,
    bestStreak: 0,
    totalGuessesOnWins: 0,
    guessDistribution: Array(7).fill(0),
    lastGameNumber: null,
    hasPlayedArchive: false,
  });

  useEffect(() => {
    let cancelled = false;
    async function loadStats() {
      try {
        const remote = await fetchRemoteStats(isTV ? "tv" : "movie");
        if (!cancelled && remote) {
          if (remote.archive_access) onArchiveAccess?.();
          if (remote.premium) onPremium?.();
          onStreakConfirmed?.(remote.current_streak ?? 0);
          const mapped = {
            totalGames: remote.total_games ?? 0,
            wins: remote.wins ?? 0,
            losses: remote.losses ?? 0,
            currentStreak: remote.current_streak ?? 0,
            bestStreak: remote.best_streak ?? 0,
            totalGuessesOnWins: remote.total_guesses_on_wins ?? 0,
            guessDistribution:
              remote.guess_distribution && remote.guess_distribution.length === 7
                ? remote.guess_distribution
                : Array(7).fill(0),
            lastGameNumber: remote.last_game_number ?? null,
            hasPlayedArchive: !!remote.has_played_archive,
          };
          setStats(mapped);
          try {
            if (remote.is_initialized) {
              localStorage.setItem(STATS_KEY, JSON.stringify(mapped));
            } else {
              localStorage.removeItem(STATS_KEY);
            }
          } catch {}
          return;
        }
      } catch (err) {
        console.error("Failed to load remote stats, falling back to local", err);
      }
      try {
        const raw = localStorage.getItem(STATS_KEY);
        if (!cancelled && raw) {
          const parsed = JSON.parse(raw);
          if (parsed) setStats(parsed);
        }
      } catch {}
    }
    loadStats();
    return () => { cancelled = true; };
  }, []);

  const [statsRecorded, setStatsRecorded] = useState(false);
  const [showStatsModal, setShowStatsModal] = useState(false);
  const [percentile, setPercentile] = useState(null);
  const [statsDepth, setStatsDepth] = useState(null);
  const [statsDepthLoading, setStatsDepthLoading] = useState(false);
  const [todayDistribution, setTodayDistribution] = useState(null);
  const [todayDistributionLoading, setTodayDistributionLoading] = useState(false);

    // 🔥 Streak glow logic
  const hasHotStreak = stats.currentStreak >= 3;
  const isTiedBestStreak =
    hasHotStreak && stats.bestStreak === stats.currentStreak;

  const [showPostGameExtras, setShowPostGameExtras] = useState(false); // ⬅️ add this
  const [openGuessBucket, setOpenGuessBucket] = useState(null);
  const [openTodayBucket, setOpenTodayBucket] = useState(null);
  const [animateGuessBars, setAnimateGuessBars] = useState(false);

  const [hasLoadedSavedGame, setHasLoadedSavedGame] = useState(false);

  const isFinished = status !== "playing";

  function normalize(str) { return str.trim().toLowerCase(); }
  function buildMovieKey(movie) { if (!movie) return ""; return `${normalize(movie.title || "")}__${movie.year || ""}`; }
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
  function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }



  // [App.jsx] Inside GameBoard

function handleShareToTwitter() {
  const code = generateShareCode();
  const shareUrl = `https://castme.wtf/s/${code}`;

  // Wordle-style: the tweet's own text is the real score + emoji grid (works
  // everywhere, no image load required), while the `url` param separately
  // gets unfurled by Twitter into the rich image card underneath.
  const text = buildEmojiGrid();
  const intentUrl = `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(shareUrl)}`;

  window.open(intentUrl, "_blank", "noopener,noreferrer");

  if (!isPreviewMode && !isArchiveMode) trackEvent("share_twitter", { gameNumber: puzzle.gameNumber });
}


  function updateSuggestionsDirection() {
    if (!inputWrapperRef.current) return;
    const rect = inputWrapperRef.current.getBoundingClientRect();
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight;
    const spaceBelow = viewportHeight - rect.bottom;
    const MAX_LIST_HEIGHT = 228;
    setSuggestionsUp(spaceBelow < MAX_LIST_HEIGHT);
  }
// [App.jsx] Inside GameBoard, replaces the old handleShareResult

  // Shared source of truth for the share card's "progression" narrative:
  // row 0 is the single actor revealed at puzzle start, then one row per
  // wrong/skip attempt (auto = revealed via the fixed reveal order, amber/
  // gold = discovered early via a warmth/shared-cast overlap), and — on a
  // win — a completion row equal in length to the final progression row,
  // recolored green. Both generateShareCode() (the compact code used by the
  // canvas image) and buildEmojiGrid() (the plain-text Wordle-style grid)
  // derive from this same computation so the two never drift apart.
  function buildProgressionModel() {
    const norm = (n) => String(n || "").trim().toLowerCase(); // must match sharedActorNames' normalization above
    const correctIdx = attemptStates.indexOf("correct");
    const won = correctIdx !== -1;
    const usedCount = attemptStates.filter((s) => s !== "empty").length;
    const numAttemptRows = won ? correctIdx : usedCount;
    const totalAttemptsUsed = won ? correctIdx + 1 : usedCount;

    // One slot per REAL distinct actor, tracked by identity (name) --
    // critical because a guess's warmth overlap and the sequential
    // auto-reveal can point at the exact same actor (either in the same
    // turn, or a warmth hit landing on someone auto-revealed turns
    // earlier). Treating those as two separate cells double-counted real
    // actors and inflated the completion row past how many were actually
    // shown to the player. A slot starts "auto" and can only ever be
    // upgraded to amber/gold (never the reverse, never duplicated).
    const slotIndexByName = new Map();
    const cells = [];
    if (actors[0]) {
      slotIndexByName.set(norm(actors[0].name), 0);
      cells.push({ type: "auto" });
    }
    const rows = [[...cells]];

    let autoRevealIdx = 1;
    const attemptChunks = [];

    for (let i = 0; i < numAttemptRows; i++) {
      const detail = attemptDetails[i];
      const uniqueShared = [...new Set(
        (detail?.sharedActors || []).map((a) => norm(a?.name ?? a)).filter(Boolean)
      )];
      const tier = (detail?.sharedCast || 0) >= 2 ? 2 : uniqueShared.length > 0 ? 1 : 0;
      const tierType = tier >= 2 ? "gold" : "amber";

      // Warmth first -- creates a new slot for a not-yet-known actor, or
      // upgrades an existing auto slot to this guess's tier.
      let newOrangeCount = 0;
      let upgradeCount = 0;
      for (const name of uniqueShared) {
        if (slotIndexByName.has(name)) {
          const idx = slotIndexByName.get(name);
          if (cells[idx].type === "auto") {
            cells[idx] = { type: tierType }; // replace, never mutate -- earlier row snapshots still reference the old object
            upgradeCount++;
          }
        } else {
          slotIndexByName.set(name, cells.length);
          cells.push({ type: tierType });
          newOrangeCount++;
        }
      }

      // Auto-reveal second -- only adds a cell if this exact actor isn't
      // already represented (e.g. this same guess's warmth just claimed them).
      let newAutoCount = 0;
      if (autoRevealIdx < actors.length) {
        const name = norm(actors[autoRevealIdx].name);
        autoRevealIdx++;
        if (!slotIndexByName.has(name)) {
          slotIndexByName.set(name, cells.length);
          cells.push({ type: "auto" });
          newAutoCount = 1;
        }
      }

      attemptChunks.push({ newAutoCount, newOrangeCount, upgradeCount, tier });
      rows.push([...cells]);
    }

    if (won) rows.push(cells.map(() => ({ type: "green" })));

    return { won, totalAttemptsUsed, attemptChunks, rows };
  }

  function generateShareCode() {
    const prefix = isTV ? "tv" : "mv";
    const b36 = (n) => Math.max(0, Math.min(35, n)).toString(36);
    const { won, totalAttemptsUsed, attemptChunks } = buildProgressionModel();
    const rowsPacked = attemptChunks
      .map((c) => `${b36(c.newAutoCount)}${b36(c.newOrangeCount)}${b36(c.upgradeCount)}${b36(c.tier)}`)
      .join("");
    return `${prefix}-${puzzle.gameNumber}-p1-${won ? "1" : "0"}-${b36(TOTAL_GUESSES)}-${b36(totalAttemptsUsed)}-${rowsPacked}`;
  }

  // Wordle-style plain-text result: real squares, no image required. This
  // is what actually made Wordle's share spread -- pure text that renders
  // natively everywhere, no attachment/load needed.
  const CELL_EMOJI = { auto: "⬛", amber: "🟧", gold: "🟨", green: "🟩" };
  function buildEmojiGrid() {
    const { won, totalAttemptsUsed, rows } = buildProgressionModel();
    const scoreText = won ? `${totalAttemptsUsed}/${TOTAL_GUESSES}` : `X/${TOTAL_GUESSES}`;
    const gridText = rows.map((row) => row.map((c) => CELL_EMOJI[c.type] || "⬛").join("")).join("\n");
    return `${isTV ? "CastMe TV" : "CastMe"} #${puzzle.gameNumber} ${scoreText}\n${gridText}`;
  }

// [App.jsx] Inside GameBoard

// API_BASE, not window.location.origin -- in local/LAN dev the frontend
// and backend are different origins (see VITE_API_BASE), and hitting the
// frontend's own origin for this path 404s to its SPA fallback (real
// HTML, status 200) rather than a real PNG, silently attaching a fake
// "image" that nothing can actually open.
function shareImageUrl(code) {
  return `${API_BASE}/api/og/${code}.png`;
}

async function handleCopyText() {
  const code = generateShareCode();
  const shareUrl = `https://castme.wtf/s/${code}`;
  const text = `${buildEmojiGrid()}\n${shareUrl}`;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      setShowCopyToast(true);
      setTimeout(() => setShowCopyToast(false), 1200);
      if (!isPreviewMode && !isArchiveMode) trackEvent("share_clipboard", { gameNumber: puzzle.gameNumber });
      return;
    }
  } catch {
    // last resort
  }
  window.prompt("Copy your result:", text);
}

async function handleSaveImage() {
  const code = generateShareCode();
  try {
    const response = await fetch(shareImageUrl(code));
    if (response.ok) {
      const blob = await response.blob();
      const file = new File([blob], `castme-${puzzle.gameNumber}.png`, { type: blob.type || "image/png" });

      // Mobile: a web page can't write directly to Camera Roll -- the OS
      // share sheet's own "Save Image"/"Save to Photos" action, reached via
      // navigator.share with just the file (no text), is the only path.
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({ files: [file] });
          if (!isPreviewMode && !isArchiveMode) trackEvent("share_native_image", { gameNumber: puzzle.gameNumber });
          return;
        } catch (shareErr) {
          if (shareErr?.name === "AbortError") return;
          // real error — fall through
        }
      }

      // Desktop: copy the image itself so it can be pasted anywhere.
      if (navigator.clipboard && navigator.clipboard.write) {
        try {
          await navigator.clipboard.write([new ClipboardItem({ [blob.type || "image/png"]: blob })]);
          setShowCopyToast(true);
          setTimeout(() => setShowCopyToast(false), 1200);
          if (!isPreviewMode && !isArchiveMode) trackEvent("share_clipboard_image", { gameNumber: puzzle.gameNumber });
          return;
        } catch {
          // fall through to a real download
        }
      }

      // Last resort: trigger an actual file download.
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = blobUrl;
      a.download = `castme-${puzzle.gameNumber}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(blobUrl);
      if (!isPreviewMode && !isArchiveMode) trackEvent("share_download_image", { gameNumber: puzzle.gameNumber });
    }
  } catch {
    // nothing more we can do
  }
}


  function recordGameResult(result, guessesUsed) {
    if (isArchiveMode) {
      recordArchiveGame({
        gameNumber: puzzle.gameNumber,
        puzzleDate: puzzle.date,
        result,
        attempts: guessesUsed,
        gameType: isTV ? "tv" : "movie",
      });
      return;
    }
    if (statsRecorded) return;
    setStatsRecorded(true);
    // hasPlayedArchive comes from the server (archived_player_games, shared
    // across movies/TV) — used to introduce the archive to anyone who's
    // never tried it, shown only on a win.
    if (!isPreviewMode) onGameFinished?.(result, { hasPlayedArchive: stats.hasPlayedArchive });

    // Welcome puzzle is a guaranteed-good first impression for brand-new
    // anon_ids (see /api/puzzle?day=welcome) — deliberately doesn't touch
    // real stats/streak, same spirit as archive mode above but with no
    // separate history table since it's not meant to be tracked at all.
    if (isWelcomeMode) return;

    setStats((prev) => {
      const next = { ...prev };
      const dist =
        Array.isArray(prev.guessDistribution) && prev.guessDistribution.length === 7
          ? [...prev.guessDistribution]
          : Array(7).fill(0);

      next.totalGames += 1;

      // Mirror the server's gap check (backend/index.js apply-result) so the
      // optimistic client update doesn't show a continued streak for a few
      // seconds when a day was actually skipped — it's about to get
      // corrected by the server sync below regardless, but should be right
      // immediately instead of just eventually.
      const skippedDay =
        prev.lastGameNumber != null &&
        puzzle.gameNumber != null &&
        puzzle.gameNumber - prev.lastGameNumber > 1;

      if (result === "won") {
        next.wins += 1;
        next.currentStreak = skippedDay ? 1 : next.currentStreak + 1;
        if (next.currentStreak > next.bestStreak) {
          next.bestStreak = next.currentStreak;
        }
        next.totalGuessesOnWins += guessesUsed;
        const idx = Math.min(6, Math.max(1, guessesUsed)) - 1;
        dist[idx] += 1;
      } else {
        next.losses += 1;
        next.currentStreak = 0;
        dist[6] += 1;
      }

      next.lastGameNumber = puzzle.gameNumber ?? next.lastGameNumber;
      next.guessDistribution = dist;

      try {
        localStorage.setItem(STATS_KEY, JSON.stringify(next));
      } catch {}

      return next;
    });
    // inside GameBoard -> recordGameResult(result, guessesUsed)
      if (isPreviewMode || isArchiveMode) return;
      // Delay server sync until after all animations complete (~8s)
      setTimeout(() => {
        applyGameResultOnServer(result, guessesUsed, puzzle.gameNumber, isHardMode,  isTV ? "tv" : "movie")
        .then((serverStats) => {
        if (!serverStats) return;
        const mapped = {
          totalGames: serverStats.total_games ?? 0,
          wins: serverStats.wins ?? 0,
          losses: serverStats.losses ?? 0,
          currentStreak: serverStats.current_streak ?? 0,
          bestStreak: serverStats.best_streak ?? 0,
          totalGuessesOnWins: serverStats.total_guesses_on_wins ?? 0,
          guessDistribution:
            serverStats.guess_distribution && serverStats.guess_distribution.length === 7
              ? serverStats.guess_distribution
              : Array(7).fill(0),
          lastGameNumber: serverStats.last_game_number ?? null,
        };
        setStats(mapped);
        try { localStorage.setItem(STATS_KEY, JSON.stringify(mapped)); } catch {}
      })
      .catch((err) => {
        console.error("Failed to sync stats to server", err);
      });
      }, 8000);
  }

  function renderAttemptRow(final = false) {
    let data = attemptStates;
    if (final) {
      const lastIdx = attemptStates.reduce(
        (acc, state, idx) => (state !== "empty" ? idx : acc),
        -1
      );
      data = lastIdx === -1 ? [] : attemptStates.slice(0, lastIdx + 1);
    }
    if (data.length === 0) return null;

    const hasEffect = !final && attemptRowEffect;

    return (
      <div className="attempt-row-container">
        {hasEffect && (
          <div
            className={
              "attempt-row-strip " +
              (attemptRowEffect === "win"
                ? "attempt-row-strip-win"
                : attemptRowEffect === "skip"
                ? "attempt-row-strip-skip"
                : "attempt-row-strip-fail")
            }
          />
        )}

        <div
          className={
            "attempt-row " +
            (hasEffect ? "attempt-row-joined attempt-row-hide-boxes" : "")
          }
        >
          {data.map((state, idx) => {
            const detail = attemptDetails[idx];
            const isOpen = openAttemptIndex === idx && state !== "empty";
            let label = `Attempt #${idx + 1}`;
            if (detail) {
              if (detail.type === "skip") {
                const actorIndex = idx + 2;
                label =
                  actorIndex > actors.length
                    ? "Skip → no new actor to reveal"
                    : `Skip → Actor #${actorIndex} revealed`;
              } else if (detail.type === "guess" && detail.guess) {
                label = `Guess #${idx + 1}: “${detail.guess}”`;
                if (detail.sharedCast > 0) {
                 const names = (detail.sharedActors || []).map((a) => a?.name || a).slice(0, 2).join(", ");
                  label += names
                    ? ` — shares ${names}${detail.sharedCast > 2 ? " +more" : ""}`
                    : ` — shares ${detail.sharedCast} cast`;
                }
              }
            }
          return (
            <div
              key={idx}
              className="attempt-box-wrapper"
              onMouseDown={(e) => e.preventDefault()}
              onTouchStart={(e) => e.preventDefault()}
              onMouseEnter={() => {
                if (state !== "empty" && window.matchMedia("(hover: hover)").matches) {
                  setOpenAttemptIndex(idx);
                }
              }}
              onMouseLeave={() => {
                if (window.matchMedia("(hover: hover)").matches) {
                  setOpenAttemptIndex((prev) => (prev === idx ? null : prev));
                }
              }}
              onClick={(e) => {
                e.stopPropagation();
                setOpenAttemptIndex((prev) => (prev === idx ? null : idx));
              }}
            >
              <div
                className={
                  "attempt-box " +
                  (state === "wrong"
                    ? "attempt-box-wrong"
                    : state === "correct"
                    ? "attempt-box-correct"
                    : state === "skip"
                    ? "attempt-box-skip"
                    : "") +
                  (state === "wrong" && detail && detail.sharedCast > 0
                    ? (detail.sharedCast >= 2 ? " attempt-box-hot" : " attempt-box-warm")
                    : "")
                }
              />
              {isOpen && (
                <div
                  className="attempt-tooltip"
                  onClick={(e) => {
                    e.stopPropagation();
                    setOpenAttemptIndex(null);
                    try {
                      if (typeof window !== "undefined" && window.matchMedia("(hover: none)").matches) {
                        inputRef.current?.focus({ preventScroll: true });
                      }
                    } catch {}
                  }}
                >
                  {label}
                </div>
              )}
            </div>
          );
          })}
        </div>
      </div>
    );
  }

  useEffect(() => {
    if (DISABLE_CACHE) return;
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const data = JSON.parse(saved);
        if (data) {

          // Guard against corrupted/old cache missing critical fields
            if (!data.attemptStates || !Array.isArray(data.attemptStates)) {
              localStorage.removeItem(STORAGE_KEY);
              return;
            }
          setRevealedCount(data.revealedCount ?? 1);
          setStatus(data.status ?? "playing");
          setGuessesLeft(data.guessesLeft ?? TOTAL_GUESSES);
          if (Array.isArray(data.attemptStates)) {
            setAttemptStates(
              data.attemptStates.map((s) => (s === "skipped" ? "skip" : s))
            );
          }
          if (Array.isArray(data.guessedTitles)) setGuessedTitles(data.guessedTitles);
          if (Array.isArray(data.attemptDetails)) setAttemptDetails(data.attemptDetails);
          if (typeof data.statsRecorded === "boolean") setStatsRecorded(data.statsRecorded);

          if (data.status && data.status !== "playing") {
            setRestoredFromCache(true);
            if (!isPreviewMode && !isArchiveMode) onGameFinished?.();
          }
        }
      }
      setGuess("");
      setSuggestions([]);
    } catch {}
    finally {
      setHasLoadedSavedGame(true);
    }
  }, [STORAGE_KEY, DISABLE_CACHE]);

  useEffect(() => {
    if (DISABLE_CACHE || !hasLoadedSavedGame) return;
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          revealedCount,
          status,
          guessesLeft,
          attemptStates,
          guessedTitles,
          statsRecorded,
          attemptDetails,
        })
      );
    } catch {}
  }, [
    hasLoadedSavedGame,
    revealedCount,
    status,
    guessesLeft,
    attemptStates,
    guessedTitles,
    statsRecorded,
    attemptDetails,
    STORAGE_KEY,
    DISABLE_CACHE,
  ]);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(STATS_KEY);
      if (!saved) return;
      const data = JSON.parse(saved);
      if (data) setStats((prev) => ({ ...prev, ...data }));
    } catch {}
  }, []);

  // Single-scroll guard to prevent multiple scrolls
  // inside GameBoard
// Single-scroll guard to prevent multiple scrolls
// Single-scroll guard to prevent multiple scrolls
const hasScrolledToPosterRef = useRef(false);

// Poster reveal effect — handles both win and loss
// Poster reveal effect — same behavior for win AND loss
// Poster reveal + scroll choreography for both win and loss
// Poster reveal + scroll – simple, same for win & loss
useEffect(() => {
  // Only run when the game is finished
  if (status !== "won" && status !== "lost") {
    setShowPoster(false);
    return;
  }

  // If finished game was loaded from cache: show poster, no scroll
  if (restoredFromCache) {
    setShowPoster(true);
    return;
  }

  // Fresh completion (today’s puzzle), tiles are already scheduled to reveal
  const BEAT_MS = 2100; // let tiles + message finish

  const t = setTimeout(() => {
    // turn poster on (starts sheen)
    setShowPoster(true);

    // scroll the WHOLE game column to top, like before
    const container = document.querySelector(".container");
    if (container) {
      container.scrollIntoView({ behavior: "smooth", block: "start" });
    } else {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }, BEAT_MS);

  return () => clearTimeout(t);
}, [status, restoredFromCache]);






  
  // Show post-game extras after poster reveal — stats no longer auto-open
  useEffect(() => {
    if (!isFinished || !showPoster || restoredFromCache || isArchiveMode) return;
    const t = setTimeout(() => {
      setShowPostGameExtras(true);
    }, 4200);
    return () => clearTimeout(t);
  }, [isFinished, showPoster, restoredFromCache]);

  useEffect(() => {
    if (!isFinished || isArchiveMode || isPreviewMode) return;
    const attemptsUsed = attemptStates.filter(s => s && s !== "empty").length;
    fetchPercentile(puzzle.gameNumber, attemptsUsed, status)
      .then(p => setPercentile(p));
    // Refresh every 60s so it updates live
    const interval = setInterval(() => {
      fetchPercentile(puzzle.gameNumber, attemptsUsed, status)
        .then(p => setPercentile(p));
    }, 60000);
    return () => clearInterval(interval);
  }, [isFinished, status]);

  useEffect(() => {
    if (showStatsModal) {
      setAnimateGuessBars(false);
      const timeout = setTimeout(() => {
        setAnimateGuessBars(true);
      }, 400);
      return () => clearTimeout(timeout);
    } else {
      setAnimateGuessBars(false);
    }
  }, [showStatsModal]);

  useEffect(() => {
    if (!showStatsModal || !isPremium) {
      setStatsDepth(null);
      return;
    }
    let cancelled = false;
    setStatsDepthLoading(true);
    fetchStatsDepth({ gameType: isTV ? "tv" : "movie" })
      .then((data) => { if (!cancelled) setStatsDepth(data); })
      .catch(() => { if (!cancelled) setStatsDepth(null); })
      .finally(() => { if (!cancelled) setStatsDepthLoading(false); });
    return () => { cancelled = true; };
  }, [showStatsModal, isPremium, isTV]);

  useEffect(() => {
    if (!showStatsModal || !isPremium || !puzzle?.gameNumber) {
      setTodayDistribution(null);
      return;
    }
    let cancelled = false;
    setTodayDistributionLoading(true);
    fetchTodayDistribution({ gameNumber: puzzle.gameNumber, gameType: isTV ? "tv" : "movie" })
      .then((data) => { if (!cancelled) setTodayDistribution(data); })
      .catch(() => { if (!cancelled) setTodayDistribution(null); })
      .finally(() => { if (!cancelled) setTodayDistributionLoading(false); });
    return () => { cancelled = true; };
  }, [showStatsModal, isPremium, isTV, puzzle?.gameNumber]);

  useEffect(() => {
    if (!isFinished) {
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
  }, [isFinished]);

  useEffect(() => {
    if (!isFinished) return;
    if (timeLeftSec === null) return;
    if (timeLeftSec <= 0) window.location.reload();
  }, [isFinished, timeLeftSec]);

  const [isPending, startTransition] = useTransition();

  function handleInputChange(e) {
    const value = e.target.value;
    startTransition(() => setGuess(value));
    setSelectedMovie(null);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    const trimmed = value.trim();

    // Reset dropdown when input small
    if (trimmed.length < 2) {
      setSuggestions([]);
      setSuggestionsLoading(false); // not loading for <2 chars
      setSuggestionsUp(false);
      return;
    }

    const cached = cacheRef.current[trimmed];
    if (cached) {
      setSuggestions(cached);
      setSuggestionsLoading(false); // using cache, not loading
      requestAnimationFrame(updateSuggestionsDirection);
      return;
    }

    // Start a new search
    setSuggestionsLoading(true);
    setSuggestions([]); // clear while searching to avoid stale items
    debounceRef.current = setTimeout(async () => {
      try {
        const results = isTV ? await searchShows(value) : await searchMovies(value);
        cacheRef.current[trimmed] = results;
        setSuggestions(results);
        setSuggestionsLoading(false);
        if (results.length) {
          requestAnimationFrame(updateSuggestionsDirection);
        } else {
          setSuggestionsUp(false);
        }
      } catch {
        setSuggestions([]);
        setSuggestionsLoading(false);
        setSuggestionsUp(false);
      }
    }, 300);
  }

  function handleSuggestionClick(suggestion) {
    setGuess(suggestion.title);
    setSelectedMovie(suggestion);
    setSuggestions([]);
    setSuggestionsLoading(false);
    try { inputRef.current?.focus({ preventScroll: true }); } catch {}
  }

async function handleSubmit(e) {
  e.preventDefault();
  if (status !== "playing") return;

  // Close any open attempt tooltip when submitting a guess/skip
  setOpenAttemptIndex(null);

  if (attemptStates.every(s => s === "empty")) onFirstGuess?.();

  const trimmed = guess.trim();
  const normalizedInput = normalize(trimmed);

  // === SKIP (unchanged) ===
  if (!trimmed && !isHardMode) {
    if (guessesLeft <= 0) return;
    const attemptIndex = attemptStates.findIndex((s) => s === "empty");
    if (attemptIndex === -1) return;

    const nextStates = [...attemptStates];
    nextStates[attemptIndex] = "skip";
    const guessesUsedNow = nextStates.filter((s) => s !== "empty").length;

    setAttemptStates(nextStates);
    setAttemptDetails((prev) => {
      const next = [...prev];
      next[attemptIndex] = { type: "skip" };
      return next;
    });

    const newGuessesLeft = guessesLeft - 1;
    setGuessesLeft(newGuessesLeft);
    setRevealedCount((prev) => {
      const next = Math.min(actors.length, prev + 1);
      if (!isPreviewMode && !isArchiveMode) {
        revealActor({ gameNumber: puzzle.gameNumber, actorIndex: next - 1, actorName: actors[next - 1].name, gameType: storagePrefix === "casted-tv-v2" ? "tv" : "movie", });
      }
      return next;
    });

    setGuess("");
    setSelectedMovie(null);
    setSuggestions([]);
    setSuggestionsLoading(false); // ← add here
    setShowSkipGhost(true);
    setTimeout(() => setShowSkipGhost(false), 450);

    setAttemptRowEffect("skip");
    setAttemptMessage("");
    setTimeout(() => {
      setAttemptRowEffect(null);
      setAttemptMessage("");
    }, 1300);
    
    if(!isPreviewMode && !isArchiveMode){
      trackEvent("guess", {
        gameNumber: puzzle.gameNumber,
        meta: {
          gameType: isTV ? "tv" : "movie",
          attemptNumber: attemptIndex + 1,
          kind: "skip",
          guessesUsed: guessesUsedNow,
        },
      });
      
      // Log skip to backend as a "guess" with outcome = "skip"
      submitGuess({
        gameNumber: puzzle.gameNumber,
        guess: "",
        answerTitle: puzzle.movie.title,
        gameType: isTV ? "tv" : "movie",
      });
  }
    if (newGuessesLeft <= 0) {

      setAttemptMessage(pick(["Out of skips", "Skipped out", "Tough one", "Almost"]));

      recordGameResult("lost", guessesUsedNow);
      if(!isPreviewMode && !isArchiveMode){
        trackEvent("failed", {
          gameNumber: puzzle.gameNumber,
          meta: { gameType: isTV ? "tv" : "movie", attempts: guessesUsedNow },
        });
      }

      setTimeout(() => {
        setStatus("lost");
      }, 2000);
    }

    return;
  }

  // === NORMAL GUESS (UPDATED) ===

  const normalizedPuzzleTitle = normalize(puzzle.movie.title || "");

  let effectiveMovie = null;

  // 1) If they *did* click a suggestion and text still matches that suggestion
  if (selectedMovie && normalize(selectedMovie.title || "") === normalizedInput) {
    effectiveMovie = selectedMovie;
  } else {
    // 2) If their typed text matches any suggestion title (case-insensitive),
    //    treat it as if they clicked that suggestion.
    const matchFromSuggestions =
      suggestions.find((s) => normalize(s.title || "") === normalizedInput) || null;

    if (matchFromSuggestions) {
      effectiveMovie = matchFromSuggestions;
    }
    // 3) If no suggestion match, but the text IS the answer title, accept as correct.
    else if (normalizedInput === normalizedPuzzleTitle) {
      effectiveMovie = puzzle.movie;
    } else {
      // Not a recognized movie (not in dropdown and not the answer) → ignore like before.
      return;
    }
  }

  const attemptIndex = attemptStates.findIndex((s) => s === "empty");
  if (attemptIndex === -1) return;

  const guessKey = buildMovieKey(effectiveMovie);
  const normalizedMovieTitle = normalize(effectiveMovie.title || "");

  // Duplicate protection
  if (
    guessedTitles.includes(guessKey) ||
    guessedTitles.includes(normalizedMovieTitle)
  ) {
    const mediaLabel = isTV ? "show" : "movie";
    setRepeatGuessMessage(`Already guessed this ${mediaLabel}.`);
    setGuess("");
    setSelectedMovie(null);
    setSuggestions([]);
    setSuggestionsLoading(false); // ensure dropdown isn't stuck loading
    setTimeout(() => setRepeatGuessMessage(""), 1500);
    return;
  }

  const correct = normalizedMovieTitle === normalizedPuzzleTitle;
  const guessesUsedNow =
    attemptStates.filter((s) => s !== "empty").length + 1;

  // Ask backend to judge the guess
// Determine outcome client-side instantly, log to backend in background
  let outcome = normalizedMovieTitle === normalizedPuzzleTitle ? "correct" : "wrong";
    //if (!isPreviewMode) {
      submitGuess({
        gameNumber: puzzle.gameNumber,
        guess: effectiveMovie.title,
        guessMovieId: effectiveMovie.id,                 // internal movies.id from search
        answerTitle: puzzle.movie.title,
        gameType: isTV ? "tv" : "movie",
      })
        .then((res) => {
          if ((outcome === "wrong" || outcome === "correct") && res && typeof res.sharedCast === "number") {
            setAttemptDetails((prev) => {
              const next = [...prev];
              const existing = next[attemptIndex] || { type: "guess", guess: effectiveMovie.title };
              next[attemptIndex] = {
                ...existing,
                correct: outcome === "correct",
                sharedCast: res.sharedCast,
                sharedActors: res.sharedActors || [],
                guessYear: res.guessYear ?? null,
                yearDir: res.yearDir ?? null,
                sharedGenres: res.sharedGenres || [],
                guessGenres: res.guessGenres || [],
                creatorMatch: !!res.creatorMatch,
                guessCreator: res.guessCreator ?? null,
                guessPoster: res.guessPoster ?? null,
              };
              return next;
            });
          }
        })
        .catch(() => {});
    //}

  if (outcome === "correct") {
    // --- CORRECT BRANCH ---
    setAttemptStates((prev) => {
      const next = [...prev];
      next[attemptIndex] = "correct";
      return next;
    });
    setAttemptDetails((prev) => {
      const next = [...prev];
      next[attemptIndex] = { type: "guess", guess: trimmed };
      return next;
    });

    // ✅ Write won status to cache immediately so a reload mid-animation restores correctly
    try {
      const snap = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
      snap.status = "won";
      snap.statsRecorded = true;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(snap));
    } catch {}

    let msg = "";
    if (guessesUsedNow === 1) {
      msg = pick([
        "Wizard",
        "Genius",
        "Masterclass",
        "Savant",
        "Surgical",
        "One Take",
        "Unreal",
      ]);
    } else if (guessesUsedNow >= 2 && guessesUsedNow <= 3) {
      msg = pick(["Certified", "Elite"]);
    } else if (guessesUsedNow === 4) {
      msg = pick(["Nice", "Well done", "Calm"]);
    } else if (guessesUsedNow === 5 || guessesUsedNow === 6) {
      msg = pick(["Resilient", "Grit", "Clutch", "Survived"]);
    }
    setAttemptMessage(msg);

    setFlashState("correct");
    setShowCorrectCheck(true);

    recordGameResult("won", guessesUsedNow);
    if(!isPreviewMode && !isArchiveMode){
      trackEvent("guess", {
        gameNumber: puzzle.gameNumber,
        meta: {
          gameType: isTV ? "tv" : "movie",
          attemptNumber: attemptIndex + 1,
          correct: true,
          guessesUsed: guessesUsedNow,
        },
      });
      trackEvent("solved", {
        gameNumber: puzzle.gameNumber,
        meta: { gameType: isTV ? "tv" : "movie", attempts: guessesUsedNow },
      });
    }
    setTimeout(() => {
      setAttemptRowEffect(null);
      setAttemptMessage("");
      setFlashState(null);
      setShowCorrectCheck(false);

      setRevealedCount(actors.length);
      setStatus("won");
      setSuggestions([]);
      setSuggestionsLoading(false);
      setSelectedMovie(null);
    }, 500); // ← was 1200
    return;
  }

  // --- WRONG BRANCH (recognized movie from dropdown) ---
  if(!isPreviewMode && !isArchiveMode){
    trackEvent("guess", {
      gameNumber: puzzle.gameNumber,
      meta: {
        gameType: isTV ? "tv" : "movie",
        attemptNumber: attemptIndex + 1,
        correct: false,
        guessesUsed: guessesUsedNow,
      },
    });
  }
  setAttemptStates((prev) => {
    const next = [...prev];
    next[attemptIndex] = "wrong";
    return next;
  });
  setAttemptDetails((prev) => {
    const next = [...prev];
    next[attemptIndex] = { type: "guess", guess: trimmed };
    return next;
  });
  setGuessedTitles((prev) => [...prev, guessKey]);
  setGuessesLeft((prev) => prev - 1);
  setRevealedCount((prev) => {
    const next = Math.min(actors.length, prev + 1);
    if(!isPreviewMode && !isArchiveMode){
      revealActor({ gameNumber: puzzle.gameNumber, actorIndex: next - 1, actorName: actors[next - 1].name, gameType: storagePrefix === "casted-tv-v2" ? "tv" : "movie", });
    }
    return next;
  });

  setGuess("");
  setSelectedMovie(null);
  setSuggestions([]);
  setSuggestionsLoading(false); // ← add here
  setFlashState("wrong");
  setShowWrongX(true);
  setTimeout(() => {
    setFlashState(null);
    setShowWrongX(false);
  }, 400);

  setAttemptRowEffect("fail");
  setAttemptMessage("");
  setTimeout(() => {
    setAttemptRowEffect(null);
    setAttemptMessage("");
  }, 1300);

  if (guessesLeft - 1 <= 0) {
    setAttemptMessage(pick(["Unlucky", "Almost", "Tough One"]));
    recordGameResult("lost", guessesUsedNow);
    if(!isPreviewMode && !isArchiveMode){
      trackEvent("failed", {
        gameNumber: puzzle.gameNumber,
        meta: { gameType: isTV ? "tv" : "movie", attempts: guessesUsedNow },
      });
    }

    setTimeout(() => {
      setStatus("lost");
    }, 2500);
  }

}



  const attemptsUsed = attemptStates.filter((s) => s !== "empty").length;
  const avgGuessesWins = stats.wins > 0 ? (stats.totalGuessesOnWins / stats.wins).toFixed(1) : "—";
  const winRatePercent = stats.totalGames > 0 ? Math.round((stats.wins / stats.totalGames) * 100) : null;
  const guessDistribution = Array.isArray(stats.guessDistribution) ? stats.guessDistribution : Array(7).fill(0);
  const totalGamesForBars = stats.totalGames || 0;
  const maxGuessBucket = guessDistribution.length ? Math.max(...guessDistribution) : 0;
  const perfectGames = guessDistribution[0] || 0;
  const lossRatePercent = stats.totalGames > 0 ? Math.round((stats.losses / stats.totalGames) * 100) : null;
  const earnedBadges = MILESTONE_BADGES.map((b) => ({ ...b, earned: b.check(stats) }));

  return (
    <main className="game" onClick={() => setOpenAttemptIndex(null)}>
      {isPreviewMode && showPreviewControls && (
        <PreviewControlsOverlay
          hidePreviewBadge={hidePreviewBadge}
          setHidePreviewBadge={setHidePreviewBadge}
          hideHeaderChrome={hideHeaderChrome}
          setHideHeaderChrome={setHideHeaderChrome}
          onRevealNext={previewRevealNextActor}
          onReset={previewResetBoard}
          onJumpPoster={previewJumpToPoster}
          onToggleAnswer={previewToggleAnswerCard}
          onSkip={previewSimulateSkip}
          onWrong={previewSimulateWrong}
          onCorrect={previewSimulateCorrect}
          onForceWin={previewForceWin}
          onForceLoss={previewForceLoss}
          onHideControls={() => setShowPreviewControls(false)}
        />
      )}

      {/* Tiny reopen button (only when controls are hidden) */}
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
      {attemptMessage && (
        <div className="attempt-message-overlay">
          <div className="attempt-message-bubble">{attemptMessage}</div>
        </div>
      )}
      {showCopyToast && <div className="copy-toast">Copied to clipboard!</div>}

      {/* Poster area is rendered when finished; grid stays visible above it */}
      {isFinished && (
        <div className="poster-row poster-row-top">
          <div className={`poster-shimmer-wrapper ${showPoster ? "revealed" : ""}`}>
            {showPoster && puzzle.movie.posterUrl ? (
              <img
                src={puzzle.movie.posterUrl}
                alt={puzzle.movie.title}
                className="poster-img"
              />
            ) : (
              <div className="poster-placeholder">
                {puzzle.movie.title} ({puzzle.movie.year})
              </div>
            )}
          </div>
        </div>
      )}

      {isFinished && (
        <section className="answer-card">
          {renderAttemptRow(true)}
          <div className="answer-text">
            <div className="answer-label">The answer is</div>
            <div className="answer-title">
              {puzzle.movie.title}
              {puzzle.movie.year ? ` (${puzzle.movie.year})` : ""}
            </div>
          </div>
          <div style={{
            width: "100%",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: "8px",
            marginTop: "4px",
          }}>
          {isWelcomeMode ? (
            <div style={{ fontSize: "0.85rem", opacity: 0.7, textAlign: "center" }}>
              {status === "won" ? "Nice one!" : "That's alright —"} today's real puzzle is up next…
            </div>
          ) : (
            <>
            <div style={{ fontSize: "0.82rem", opacity: 0.6, textAlign: "center" }}>
              {status === "won"
                ? `Got it in ${attemptsUsed} — can your friends beat that?`
                : "Didn't get it — think your friends would?"}
            </div>
            <button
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
                Play the CastMe archive
              </span>
              <span style={{ fontSize: "0.72rem", fontWeight: "500", opacity: 0.75, letterSpacing: "normal" }}>
                Play past puzzles you missed
              </span>
            </button>

            {isPremium && (!isTV || BOT_REPLAY_TV_ENABLED) && (
              <button
                disabled={botPathLoading}
                onClick={async () => {
                  setBotPathLoading(true);
                  try {
                    const path = await fetchBotPath(puzzle.gameNumber, isTV ? "tv" : "movie", isHardMode);
                    setBotPath(path);
                    setShowBotReplay(true);
                    trackEvent("bot_replay_viewed", { gameNumber: puzzle.gameNumber, gameType: isTV ? "tv" : "movie", isHardMode });
                  } catch (err) {
                    if (err.locked) { onRequestPremium?.("bot-replay"); return; }
                    console.error(err);
                  } finally {
                    setBotPathLoading(false);
                  }
                }}
                style={{
                  width: "100%", padding: "14px", borderRadius: "12px",
                  background: "rgba(99,102,241,0.15)", color: "#818cf8",
                  border: "1px solid rgba(99,102,241,0.4)", fontWeight: "700",
                  fontSize: "1rem", letterSpacing: "0.02em",
                  marginTop: "8px",
                  opacity: botPathLoading ? 0.65 : 1,
                  cursor: botPathLoading ? "wait" : "pointer",
                }}
              >
                {botPathLoading ? "Solving…" : "See how the bot solved it"}
              </button>
            )}

            <div style={{ display: "flex", gap: "8px", marginTop: "8px" }}>
              <button
                onClick={handleCopyText}
                style={{
                  flex: 1,
                  padding: "14px",
                  borderRadius: "12px",
                  background: "#6366f1",
                  color: "#fff",
                  border: "none",
                  fontWeight: "700",
                  fontSize: "1rem",
                  cursor: "pointer",
                  letterSpacing: "0.02em",
                }}
              >
                Copy text
              </button>
              <button
                onClick={handleSaveImage}
                style={{
                  flex: 1,
                  padding: "14px",
                  borderRadius: "12px",
                  background: "rgba(99,102,241,0.15)",
                  color: "#818cf8",
                  border: "1px solid rgba(99,102,241,0.4)",
                  fontWeight: "700",
                  fontSize: "1rem",
                  cursor: "pointer",
                  letterSpacing: "0.02em",
                }}
              >
                Save image
              </button>
            </div>

            <button type="button" className="share-twitter-btn" onClick={handleShareToTwitter}>
              Share to X
            </button>


            <button
              type="button"
              className="secondary-nav-btn"
              onClick={() => onSwitchMode?.()}
            >
              ← Back to hub
            </button>
            </>
          )}
          </div>

        </section>
      )}

      {!isWelcomeMode && isFinished && (showPostGameExtras || restoredFromCache) && (
        <section className="daily-stats-card">
          <h3>Today&apos;s stats</h3>
          <p>
            {status === "won"
              ? `Solved in ${attemptsUsed} / ${TOTAL_GUESSES} guesses.`
              : `Missed after ${attemptsUsed} guesses.`}
          </p>
          {!isArchiveMode && (
            <button
              className="stats-button"
              type="button"
              onClick={() => {
                setShowPostGameExtras(true);
                setShowStatsModal(true);
              }}
            >
              View career stats
            </button>
          )}
        </section>
      )}

      {!isWelcomeMode && isFinished && timeLeftSec !== null && (showPostGameExtras || restoredFromCache) && (
        <section className="countdown-card">
          <span>Next puzzle in</span>
          <span className={"countdown-time " + getCountdownClass(timeLeftSec)}>
            {formatTimeFromSeconds(timeLeftSec)}
          </span>
          <p className="countdown-message">
            {status === "won"
              ? "Come back tomorrow to continue your streak"
              : attemptsUsed === 0
              ? "Start your streak tomorrow"
              : "Redeem yourself tomorrow"}
          </p>
        </section>
      )}


      <div className="grid-container">
      {actors.map((actor, i) => {
        const isShared  = sharedActorNames.has(String(actor.name || "").trim().toLowerCase());
        const isVisible = i < revealedCount || isFinished || isShared;   // ← shared flips immediately
        const character = isVisible ? cleanCharacter(actor.characterName) : null;
        return (
          <div key={i} className={`grid-item ${isShared && !isFinished ? "cast-card-shared" : ""}`}>
              <div className="tile-wrapper">
                <div className={`tile flip-card ${isVisible ? "flipped" : ""}`}>
                  <div className="flip-card-inner">
                    <div className="flip-card-front">?</div>
                      <div className="flip-card-back">
                        {isVisible && (() => {
                          const tmdbSrc = actor.profileUrl;
                          const isSkeleton =
                            !tmdbSrc ||
                            tmdbSrc === "null" ||
                            tmdbSrc === "undefined" ||
                            tmdbSrc.trim?.() === "";

                          return (
                            <img
                              src={isSkeleton ? "/favicon-circle-castme-colours.png" : tmdbSrc}
                              alt={actor.name}
                              loading={i < 3 ? "eager" : "lazy"}
                              style={{
                                width: "100%",
                                height: "100%",
                                objectFit: "cover",
                                transform: isSkeleton ? "scale(1.35)" : "none",
                                objectPosition: isSkeleton ? "center 35%" : "center",
                                background: isSkeleton ? "rgba(0,0,0,0.08)" : "transparent"
                              }}
                              onError={(e) => {
                                e.currentTarget.onerror = null;
                                e.currentTarget.src = "/favicon-circle-castme-colours.png";
                                e.currentTarget.style.transform = "scale(1.35)";
                                e.currentTarget.style.objectPosition = "center 35%";
                                e.currentTarget.style.background = "rgba(0,0,0,0.08)";
                              }}
                            />
                          );
                        })()}
                      </div>
                  </div>
                </div>
              </div>
              {isShared && !isFinished && <span className="cast-card-shared-tag">in your guess</span>}
                <div className={`actor-name-box ${isVisible ? "show" : ""}`}>
                  {isVisible ? actor.name : null}
                  {character && <span className="actor-character">{character}</span>}
                </div>
            </div>
          );
        })}

        {showWrongX && <div className="wrong-flash">✕</div>}
        {showCorrectCheck && <div className="correct-flash">✓</div>}
        {showSkipGhost && <div className="skip-flash">SKIP</div>}
      </div>

      {status === "playing" && (
        <>
          {renderAttemptRow(false)}
          <p
            className={
              "status " +
              (repeatGuessMessage
                ? "status-repeat"
                : flashState === "wrong"
                ? "status-wrong"
                : flashState === "correct"
                ? "status-correct"
                : "")
            }
          >
            {repeatGuessMessage || `Guesses left: ${guessesLeft}`}
          </p>
          <form className="guess-form" onSubmit={handleSubmit}>
            <div className="guess-input-wrapper" ref={inputWrapperRef}>
              <input
                ref={inputRef}
                type="text"
                value={guess}
                onChange={handleInputChange}
                placeholder={isHardMode ? `Type the ${isTV ? "show" : "movie"}…` : `Type the ${isTV ? "show" : "movie"} or guess to skip…`}
                autoComplete="off"
              />
            {shouldShowSuggestions && (
              <ul
                className={
                  "suggestions " +
                  (
                    suggestions.length === 0
                      ? "suggestions-up"                       // always above for fallback
                      : suggestionsUp
                      ? "suggestions-up"
                      : "suggestions-down"
                  )
                }
              >
              {suggestions.length > 0 ? (
                suggestions.map((s) => {
                  const key = buildMovieKey(s);
                  const isUsed =
                    guessedTitles.includes(key) ||
                    guessedTitles.includes(normalize(s.title));
                  return (
                    <li
                      key={s.id}
                      onClick={() => handleSuggestionClick(s)}
                      className={isUsed ? "suggestion-used" : ""}
                    >
                      <span className="suggestion-title">{s.title}</span>
                        {s.year && (
                          <span className="suggestion-year">
                            {isTV
                              ? `(${s.year}${s.endYear ? `–${String(s.endYear).slice(-2)}` : s.status !== "Returning Series" ? `–${String(s.year + (s.numberOfSeasons || 1) - 1).slice(-2)}` : "–"})`
                              : `(${s.year})`}
                          </span>
                        )}
                    </li>
                  );
                })
              ) : (
                    // Only show "Not in movie list" AFTER the search finishes
                    suggestionsLoading ? (
                      <li className="suggestions-loading-row">Searching…</li>
                    ) : !suggestionsLoading && normalizedGuess.length >= 3 ? (
                      <li className="suggestion-not-found" style={{ opacity: 0.6, cursor: "default" }}>
                        {isTV ? "Not in shows list" : "Not in movie list"}
                      </li>
                    ) : null
              )}
              </ul>
            )}


            </div>
            <button type="submit">Guess</button>
          </form>
        </>
      )}
      <GuessLog attemptDetails={attemptDetails} actors={actors} isTv={storagePrefix === "casted-tv-v2"} />

      {showStatsModal && (
        <div
          className="stats-modal-backdrop"
          onClick={() => setShowStatsModal(false)}
        >
          <div className="stats-modal" onClick={(e) => e.stopPropagation()}>
            <h2>Career stats</h2>
            <p className="stats-modal-subtitle">{isTV ? "TV Shows" : "Movies"}</p>
            <div className="stats-stack">
              <div className="stat-card stat-card-primary stat-card-wins">
                <div className="stat-card-left">
                  <span className="stat-label">Wins</span>
                  <span className="stat-subtext">
                    {stats.totalGames} game{stats.totalGames === 1 ? "" : "s"} played
                  </span>
                </div>
                <span className="stat-card-main-value">{stats.wins}</span>
              </div>
              {stats.totalGames > 0 && (
                <div className="win-loss-bar" aria-hidden="true">
                  <div
                    className="win-loss-bar-wins"
                    style={{ width: `${(stats.wins / stats.totalGames) * 100}%` }}
                  />
                </div>
              )}
              <div className="stat-card">
                <span className="stat-label">Win rate</span>
                <span className="stat-value">
                  {winRatePercent === null ? "—" : `${winRatePercent}%`}
                </span>
              </div>
              {isPremium && (
                <div className="stat-card">
                  <span className="stat-label">Losses</span>
                  <span className="stat-value">
                    {stats.losses}
                    {lossRatePercent !== null && (
                      <span className="stat-value-sub"> ({lossRatePercent}%)</span>
                    )}
                  </span>
                </div>
              )}
              <div className="stat-card">
                <span className="stat-label">Avg guesses (wins)</span>
                <span className="stat-value">{avgGuessesWins}</span>
              </div>
              <div className="stat-card">
                <span className="stat-label">Perfect games</span>
                <span className="stat-value">
                  {perfectGames}
                  <span className="stat-value-sub"> (1st guess)</span>
                </span>
              </div>
              <div
                className={
                  "stat-card" +
                  (hasHotStreak ? " stat-card-streak-glow" : "")
                }
              >
                <span className="stat-label">Current streak</span>
                <span className="stat-value">{stats.currentStreak}</span>
              </div>

              <div
                className={
                  "stat-card" +
                  (isTiedBestStreak ? " stat-card-streak-glow" : "")
                }
              >
                <span className="stat-label">Best streak</span>
                <span className="stat-value">{stats.bestStreak}</span>
              </div>
              {percentile !== null && (
                <div className="stat-card">
                  <span className="stat-label">Today's ranking</span>
                  <span className="stat-value"> <span style={{ fontSize: "0.7rem", opacity: 0.5, fontWeight: "400" }}>{percentile}% better than today's players</span></span>
                </div>
              )}
            </div>

            <div className="guess-distribution">
              <h3 className="guess-distribution-title">Guess distribution</h3>
              <div className="guess-dist-center">
                <div className="guess-dist-vertical">
                  {["1", "2", "3", "4", "5", "6", "X"].map((label, idx) => {
                    const value = guessDistribution[idx] || 0;
                    const hasValue = value > 0 && totalGamesForBars > 0;
                    if (!hasValue) return null;

                    const rawPercent = totalGamesForBars > 0 ? (value / totalGamesForBars) * 100 : 0;
                    const percentLabel = Math.round(rawPercent);

                    const BASE_PERCENT = 25;
                    let heightPercent = BASE_PERCENT;

                    if (maxGuessBucket > 0) {
                      const scale = value / maxGuessBucket;
                      heightPercent = BASE_PERCENT + scale * (100 - BASE_PERCENT);
                    }

                    const isOpen = openGuessBucket === idx;

                    return (
                      <div key={label} className="guess-dist-column">
                        <div
                          className={
                            "guess-dist-bar-vertical" +
                            (isOpen ? " guess-dist-bar-vertical-active" : "")
                          }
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
                            className={
                              "guess-dist-bar-fill-vertical" +
                              (isOpen ? " guess-dist-bar-fill-vertical-active" : "")
                            }
                            style={{ height: animateGuessBars ? `${heightPercent}%` : "0%" }}
                          />
                          {isOpen && (
                            <div className="guess-dist-tooltip">
                              <div className="guess-dist-tooltip-main">
                                {value} win{value === 1 ? "" : "s"}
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
              <p className="stats-local-note">
                Stats are stored locally on this device.
              </p>
            </div>

            <div className="badges-section">
              <h3 className="badges-title">Milestones</h3>
              <div className="badges-grid">
                {earnedBadges.map((b) => (
                  <div
                    key={b.id}
                    className={"badge-chip" + (b.earned ? " badge-chip-earned" : " badge-chip-locked")}
                    title={b.desc}
                  >
                    <span className="badge-icon">{b.icon}</span>
                    <span className="badge-label">{b.label}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="stats-depth">
              <h3 className="stats-depth-title">
                Stats Depth <span className="stats-depth-badge">Premium</span>
              </h3>
              {!isPremium ? (
                <div className="stats-depth-locked">
                  <p>Your rank vs. all players, hardest solves, best categories, and most-recognized actors.</p>
                  <button
                    className="htp-primary-btn"
                    type="button"
                    onClick={() => { setShowStatsModal(false); onRequestPremium?.("stats"); }}
                  >
                    Unlock with Premium
                  </button>
                </div>
              ) : statsDepthLoading ? (
                <p className="stats-depth-empty">Loading…</p>
              ) : statsDepth && (statsDepth.rank || statsDepth.hardestSolves?.length || statsDepth.bestCategories?.length || statsDepth.topActors?.length) ? (
                <div className="stats-depth-grid">
                  {statsDepth.rank && (
                    <div className="stats-depth-block">
                      <span className="stats-depth-label">Rank vs. all players</span>
                      <p>Better than {statsDepth.rank.percentile}% of all-time players</p>
                    </div>
                  )}
                  {statsDepth.hardestSolves?.length > 0 && (
                    <div className="stats-depth-block">
                      <span className="stats-depth-label">Hardest solves</span>
                      <ol className="stats-depth-list">
                        {statsDepth.hardestSolves.map((g, i) => (
                          <li key={i}>{g.title || `#${g.gameNumber}`} — {g.attempts} guesses</li>
                        ))}
                      </ol>
                    </div>
                  )}
                  {statsDepth.bestCategories?.length > 0 && (
                    <div className="stats-depth-block">
                      <span className="stats-depth-label">Best categories</span>
                      <ol className="stats-depth-list">
                        {statsDepth.bestCategories.map((c, i) => (
                          <li key={i}>{c.genre} — {c.winRate}% ({c.games} games)</li>
                        ))}
                      </ol>
                    </div>
                  )}
                  {statsDepth.topActors?.length > 0 && (
                    <div className="stats-depth-block">
                      <span className="stats-depth-label">Most recognized actors</span>
                      <ol className="stats-depth-list">
                        {statsDepth.topActors.map((a, i) => (
                          <li key={i}>{a.name} — {a.count}x</li>
                        ))}
                      </ol>
                    </div>
                  )}
                </div>
              ) : (
                <p className="stats-depth-empty">Play a few more games to unlock these insights.</p>
              )}
            </div>

            <div className="stats-depth">
              <h3 className="stats-depth-title">
                Today's Puzzle — All Players <span className="stats-depth-badge">Premium</span>
              </h3>
              {!isPremium ? (
                <div className="stats-depth-locked">
                  <p>See how everyone did on today's puzzle — the full guess distribution across all players.</p>
                  <button
                    className="htp-primary-btn"
                    type="button"
                    onClick={() => { setShowStatsModal(false); onRequestPremium?.("stats"); }}
                  >
                    Unlock with Premium
                  </button>
                </div>
              ) : todayDistributionLoading ? (
                <p className="stats-depth-empty">Loading…</p>
              ) : todayDistribution && todayDistribution.totalPlayers > 0 ? (
                <>
                  <div className="guess-dist-center">
                    <div className="guess-dist-vertical">
                      {["1", "2", "3", "4", "5", "6", "X"].map((label, idx) => {
                        const value = todayDistribution.distribution[idx] || 0;
                        const maxBucket = Math.max(...todayDistribution.distribution, 1);
                        const hasValue = value > 0;
                        if (!hasValue) return null;

                        const percentLabel = Math.round((value / todayDistribution.totalPlayers) * 100);
                        const BASE_PERCENT = 25;
                        const scale = value / maxBucket;
                        const heightPercent = BASE_PERCENT + scale * (100 - BASE_PERCENT);
                        const isOpen = openTodayBucket === idx;

                        return (
                          <div key={label} className="guess-dist-column">
                            <div
                              className={
                                "guess-dist-bar-vertical" +
                                (isOpen ? " guess-dist-bar-vertical-active" : "")
                              }
                              onMouseEnter={() => {
                                if (typeof window !== "undefined" && window.matchMedia("(hover: hover)").matches) {
                                  setOpenTodayBucket(idx);
                                }
                              }}
                              onMouseLeave={() => {
                                if (typeof window !== "undefined" && window.matchMedia("(hover: hover)").matches) {
                                  setOpenTodayBucket((current) => (current === idx ? null : current));
                                }
                              }}
                              onClick={(e) => {
                                e.stopPropagation();
                                setOpenTodayBucket((current) => (current === idx ? null : idx));
                              }}
                            >
                              <div
                                className="guess-dist-bar-fill-vertical"
                                style={{ height: `${heightPercent}%` }}
                              />
                              {isOpen && (
                                <div className="guess-dist-tooltip">
                                  <div className="guess-dist-tooltip-main">
                                    {percentLabel}%
                                  </div>
                                  <div className="guess-dist-tooltip-sub">
                                    of today's players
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
                </>
              ) : (
                <p className="stats-depth-empty">No plays recorded for today's puzzle yet.</p>
              )}
            </div>

            <button
              className="close-modal-button"
              type="button"
              onClick={() => setShowStatsModal(false)}
            >
              Close
            </button>
          </div>
        </div>
      )}

      {showBotReplay && (
        <CastMeBotReplay
          botPath={botPath}
          playerAttempts={attemptDetails.filter(Boolean)}
          answerTitle={puzzle.movie?.title || puzzle.answer?.title || puzzle.title}
          answerPoster={puzzle.movie?.posterUrl}
          actorCount={actors.length}
          onClose={() => setShowBotReplay(false)}
        />
      )}
    </main>
  );
}
