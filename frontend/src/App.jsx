import { useEffect, useRef, useState } from "react";
import { fetchPuzzle, trackEvent, fetchRemoteStats, getOrCreateAnonId, fetchAdminPuzzle, getAdminKey, setAdminKey, setPreviewMode, fetchPuzzleByDate, subscribeToPush, fetchTVPuzzle, fetchTVArchive, fetchArchive, subscribeEmail, fetchAdminTVPuzzle, confirmRestore, fetchConnectionsPuzzle, fetchConnectionsArchive, fetchAdminConnectionsPuzzle, fetchSixDegreesPuzzle, fetchSixDegreesArchive, fetchAdminSixDegreesPuzzle, fetchSixDegreesStats} from "./api";
import PremiumModal from "./PremiumModal";
import RedeemCodeModal from "./RedeemCodeModal";
import "./App.css";
import HowToPlayModal from "./HowtoPlayModal";
import WelcomeHubModal from "./WelcomeHubModal";
import SixDegreesTeaserModal from "./SixDegreesTeaserModal";
import FeedbackBoard from "./FeedbackBoard";
import SixDegreesTrialModal from "./SixDegreesTrialModal";
import AnalyticsDashboard from "./AnalyticsDashboard";
import { Analytics } from "@vercel/analytics/react";
import { SpeedInsights } from "@vercel/speed-insights/react";
import ArchiveModal from "./ArchiveModal";
import ConnectionsBoard from "./ConnectionsBoard";
import SixDegreesBoard from "./SixDegreesBoard";
import SandTransition from "./SandTransition";
import SandTrickle from "./SandTrickle";
import GameHub from "./GameHub";
import { shouldPromptReminder, isPushSupported } from "./pushHelpers";
import ActorImage from "./ActorImage";
import { HARD_MODE_ENABLED } from "./gameConstants";
import GameSkeleton from "./GameSkeleton";
import { reconcileCareerStatsIfNeeded } from "./reconcileCareerStats";
import { getTodayLocalStatus } from "./localResults";
import GameBoard from "./GameBoard";
import EmailCaptureForm from "./EmailCaptureForm";

// Single source of truth for the real, address-bar-visible routes each
// game mode lives at — no react-router, just the native History API
// (pushState/popstate) syncing these against `activeTab`.
const PATH_BY_TAB = { movies: "/movies", tv: "/tvshows", connections: "/connections", sixdegrees: "/six-degrees", hub: "/" };
const TAB_BY_PATH = { "/movies": "movies", "/tvshows": "tv", "/connections": "connections", "/six-degrees": "sixdegrees" };

// Same silhouette as the hub's favicon.png, recolored to each mode's own
// aurora theme (see the .mode-tv/.mode-connections/.mode-sixdegrees CSS)
// so a tab reads at a glance even with several modes open at once.
const FAVICON_BY_TAB = {
  hub: "/favicon.png",
  movies: "/favicon-movies.png",
  tv: "/favicon-tvshows.png",
  connections: "/favicon-connections.png",
  sixdegrees: "/favicon-sixdegrees.png",
};

// Replace your ActorImage component with this version
/* Replace ActorImage implementation with this */
// Gates the single consolidated "don't break your streak" reminder prompt
// (push notification where supported, email everywhere else/as an
// alternative) — replaces what used to be two separate, independently-timed
// popups for email and push.

function App() {
  // Captured once, before getOrCreateAnonId() (called all over the app) ever
  // runs and creates the id — true only for a visitor who has genuinely never
  // been here before. Drives the guaranteed-good "welcome puzzle" instead of
  // whatever today's real (possibly obscure) puzzle happens to be.
  const [isBrandNewVisitor] = useState(() => {
    try {
      return !localStorage.getItem("casted_anon_id") && !localStorage.getItem("casted-stats-v1");
    } catch {
      return false;
    }
  });

  const [puzzle, setPuzzle] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showHowToPlay, setShowHowToPlay] = useState(false);
  const [showWelcomeHubModal, setShowWelcomeHubModal] = useState(false);

  // Everyone lands on the hub by default now — a brand-new visitor with no
  // stated preference used to be dropped straight into the movies welcome
  // puzzle, which meant every cold/generic visitor's first touch was forced
  // through Movies regardless of what actually caught their interest. Now
  // they get a guided pick instead (see WelcomeHubModal below), and only
  // Movies/TV get a curated "welcome" puzzle instead of today's real one
  // once they DO pick a mode. A real path (/movies, /tvshows, /connections
  // — see PATH_BY_TAB/TAB_BY_PATH below) still takes priority, deep-linking
  // straight into that game. `?mode=` is a secondary bridge, not the
  // primary mechanism: the prerendered static snapshots served at those
  // same paths (see generatePrerenderedPages.js) can't link their "Play
  // now" CTA to /movies itself — that path is rewritten straight back to
  // the static file by vercel.json, never reaching this app. Linking to
  // /?mode=movies instead lands on "/" (always the real app, never
  // rewritten) and jumps straight into that game from there.
  const [hasExplicitEntryIntent] = useState(() => {
    const fromPath = TAB_BY_PATH[window.location.pathname];
    if (fromPath) return true;
    const modeParam = new URLSearchParams(window.location.search).get("mode");
    return ["movies", "tv", "connections", "sixdegrees"].includes(modeParam);
  });
  const [activeTab, setActiveTab] = useState(() => {
    const fromPath = TAB_BY_PATH[window.location.pathname];
    if (fromPath) return fromPath;
    const modeParam = new URLSearchParams(window.location.search).get("mode");
    if (["movies", "tv", "connections", "sixdegrees"].includes(modeParam)) return modeParam;
    return "hub";
  }); // "hub" | "movies" | "tv" | "connections" | "sixdegrees"

  // Captured here (a lazy useState initializer, evaluated during the FIRST
  // render) rather than read inside a useEffect -- the "keep the address
  // bar in sync with activeTab" effect further below pushState's the URL
  // down to just its bare path (e.g. "/" -> "/movies") the moment activeTab
  // resolves, which strips this query string before any effect gets a
  // chance to read it. Static archive pages' "Play this puzzle" CTA links
  // to /?mode=<mode>&archiveDate=YYYY-MM-DD; this is the only place that
  // ever reads that param.
  const [pendingArchiveDate] = useState(() => new URLSearchParams(window.location.search).get("archiveDate"));

  // Keep the address bar in sync with activeTab — every existing navigation
  // call site (hub card taps, "← Hub", post-game CTAs) already just calls
  // setActiveTab(...), so this is the only place that needs to know about
  // real URLs at all.
  useEffect(() => {
    // /analytics is a special standalone route (see isAnalytics below) that
    // isn't part of PATH_BY_TAB — without this guard, activeTab resolves to
    // "hub"/"movies" here same as any other unrecognized path, and this
    // effect would silently pushState the URL away from /analytics to "/",
    // which then flips isAnalytics false on the next render and swaps the
    // dashboard out for the normal hub.
    if (window.location.pathname === "/analytics") return;
    const path = PATH_BY_TAB[activeTab] || "/";
    if (window.location.pathname !== path) {
      window.history.pushState({ activeTab }, "", path);
    }
    // GA4's own automatic pageview only ever fires once, on whatever URL
    // the script first loads on -- pushState navigation (every mode
    // switch) is invisible to it otherwise. Firing one manually here
    // keeps GA4's Pages report actually reflecting real per-mode traffic.
    // isPreviewMode is read inside this callback (deferred to commit time,
    // after every hook in this render has already run) rather than listed
    // in the deps array below (evaluated during render, before its own
    // useState declaration further down this component) -- referencing it
    // there throws "Cannot access before initialization".
    if (!isPreviewMode && typeof window.gtag === "function") {
      window.gtag("event", "page_view", {
        page_path: path,
        page_location: window.location.origin + path,
        page_title: activeTab,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  // Swaps the browser tab's favicon per mode -- there's only one index.html
  // (no react-router, see PATH_BY_TAB above), so a static per-route icon
  // isn't possible; mutating the existing <link> tags' href is what makes
  // it look like each mode has its own tab icon anyway.
  useEffect(() => {
    const href = FAVICON_BY_TAB[activeTab] || FAVICON_BY_TAB.hub;
    document.querySelectorAll('link[rel~="icon"], link[rel="shortcut icon"]').forEach((link) => {
      link.href = href;
    });
  }, [activeTab]);

  // Browser back/forward buttons don't trigger the pushState above — this
  // is what makes them actually move activeTab (and thus the rendered
  // screen) back in sync with the URL the browser just navigated to.
  useEffect(() => {
    function handlePopState() {
      setActiveTab(TAB_BY_PATH[window.location.pathname] || "hub");
    }
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  // Plays the sand-pour transition only on the moment of ENTERING Six
  // Degrees (hub -> sixdegrees, or any other tab -> sixdegrees) — not on
  // every re-render while already there, and not when leaving.
  const prevTabRef = useRef(activeTab);
  useEffect(() => {
    if (activeTab === "sixdegrees" && prevTabRef.current !== "sixdegrees") {
      setShowSandTransition(true);

      // Six Degrees needs its own "have they seen the tutorial" flag,
      // separate from casted_seenTutorial -- that global flag is set the
      // first time ANY mode's tutorial is dismissed, so an early-access
      // premium player who already played Movies months ago would
      // otherwise never see Six Degrees' own instructions the first time
      // they actually reach it.
      if (!localStorage.getItem("casted_seenSixDegreesTutorial")) {
        setShowHowToPlay(true);
        localStorage.setItem("casted_seenSixDegreesTutorial", "1");
      }
    }
    prevTabRef.current = activeTab;
  }, [activeTab]);

  const [hasTrackedHubVisit, setHasTrackedHubVisit] = useState(false);
  const [tvPuzzle, setTvPuzzle] = useState(null);
  const [tvLoading, setTvLoading] = useState(false);
  const [tvError, setTvError] = useState("");
  const [tvTodayFinished, setTvTodayFinished] = useState(false);
  const [connectionsPuzzle, setConnectionsPuzzle] = useState(null);
  const [connectionsLoading, setConnectionsLoading] = useState(false);
  const [connectionsError, setConnectionsError] = useState("");
  const [connectionsArchiveMode, setConnectionsArchiveMode] = useState(false);
  const [connectionsArchivePuzzle, setConnectionsArchivePuzzle] = useState(null);
  const [connectionsArchiveDate, setConnectionsArchiveDate] = useState(null);
  const [showConnectionsArchive, setShowConnectionsArchive] = useState(false);
  const [sixDegreesPuzzle, setSixDegreesPuzzle] = useState(null);
  const [sixDegreesLoading, setSixDegreesLoading] = useState(false);
  const [sixDegreesError, setSixDegreesError] = useState("");
  const [sixDegreesArchiveMode, setSixDegreesArchiveMode] = useState(false);
  const [sixDegreesArchivePuzzle, setSixDegreesArchivePuzzle] = useState(null);
  const [sixDegreesArchiveDate, setSixDegreesArchiveDate] = useState(null);
  const [showSixDegreesArchive, setShowSixDegreesArchive] = useState(false);
  const [showSandTransition, setShowSandTransition] = useState(false);
  // Early-access gate: Six Degrees is blurred on the hub and gated behind
  // an "I'm interested" vote popup for everyone except premium players
  // (grandfathered or paying -- both just isPremium) and whoever has the
  // ?unlock=sixdegrees backdoor flag set (dev/testing). Premium gets it now
  // as real early access while public launch still waits on Movies/TV DAU
  // targets -- see lockedGameIds below, which is what actually reacts to
  // isPremium resolving (this flag only covers the backdoor).
  // "?unlock=sixdegrees" persists to localStorage so testing doesn't need
  // the param on every reload.
  const [sixDegreesUnlocked] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("unlock") === "sixdegrees") {
      localStorage.setItem("casted-sixdegrees-unlocked", "1");
      return true;
    }
    return localStorage.getItem("casted-sixdegrees-unlocked") === "1";
  });
  const [showSixDegreesTeaser, setShowSixDegreesTeaser] = useState(false);
  const [showFeedbackBoard, setShowFeedbackBoard] = useState(false);

  // A direct link or stale bookmark straight into /six-degrees would
  // otherwise skip the hub gate entirely -- bounce back to the hub and
  // show the teaser instead, same as clicking the blurred tile would.
  // hasSixDegreesTrialToday is declared further down (a plain const, not a
  // hook) but safe to read here: this callback only actually runs after
  // the whole component body -- including that declaration -- has finished
  // executing for this render, same reasoning as the isPreviewMode
  // reference elsewhere in this file. Without this check, a trial user
  // simply reloading mid-game (no real premium, just today's day-pass)
  // would get incorrectly kicked back out to the hub.
  useEffect(() => {
    if (activeTab === "sixdegrees" && !sixDegreesUnlocked && !hasSixDegreesTrialToday) {
      setActiveTab("hub");
      setShowSixDegreesTeaser(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // One-time "try it free" / "you haven't played yet" popup (see
  // SixDegreesTrialModal). Free users accepting the trial get access for
  // the rest of THIS local calendar day only -- stored as a plain date
  // string rather than a game_number so it self-expires at local midnight
  // without needing to know the puzzle's gameNumber before it's even been
  // fetched (the hub can show/hide the locked card before ever loading the
  // Six Degrees puzzle data).
  const [sixDegreesTrialDate, setSixDegreesTrialDate] = useState(
    () => localStorage.getItem("casted_sixdeg_trial_date") || null
  );
  const hasSixDegreesTrialToday = sixDegreesTrialDate === new Date().toDateString();
  const [showSixDegreesTrialModal, setShowSixDegreesTrialModal] = useState(false);
  const [sixDegreesTrialVariant, setSixDegreesTrialVariant] = useState("trial");

  function acceptSixDegreesTrial() {
    const today = new Date().toDateString();
    localStorage.setItem("casted_sixdeg_trial_date", today);
    setSixDegreesTrialDate(today);
    setShowSixDegreesTrialModal(false);
    setShowWelcomeHubModal(false);
    setActiveTab("sixdegrees");
  }

  // Declining ("Maybe later" / closing / backdrop click) still grants a
  // free-trial visitor today's day-pass -- the popup's job is exposure, not
  // gatekeeping on which button they happened to tap. They just don't get
  // force-redirected into the puzzle; the hub tile unlocks and they can play
  // whenever they get to it today. Premium/"nudge" decliners already have
  // real access regardless, so there's nothing to grant.
  function declineSixDegreesTrial() {
    if (sixDegreesTrialVariant === "trial") {
      const today = new Date().toDateString();
      localStorage.setItem("casted_sixdeg_trial_date", today);
      setSixDegreesTrialDate(today);
    }
    setShowSixDegreesTrialModal(false);
  }
  // Seeded from the last confirmed server response (not just "was ever
  // true") so a returning premium player's badge renders correct on the
  // very first paint instead of flashing non-premium → premium once
  // fetchRemoteStats() resolves a beat later. markPremium keeps this cache
  // in sync every time the real entitlement is (re)confirmed.
  const [isPremium, setIsPremium] = useState(() => {
    try {
      return localStorage.getItem("casted_is_premium") === "1";
    } catch {
      return false;
    }
  });
  function markPremium(value) {
    setIsPremium(value);
    setIsPremiumChecked(true);
    try {
      if (value) localStorage.setItem("casted_is_premium", "1");
      else localStorage.removeItem("casted_is_premium");
    } catch {}
  }
  // True once the real fetchRemoteStats() round-trip has actually resolved
  // this session -- isPremium itself can be a stale cached/default value
  // before then, which is fine for most UI (it's usually right, and wrong
  // for at most a beat), but the Six Degrees trial-popup decision needs to
  // be correct the one time it ever runs per visitor, so it waits on this
  // instead of reading isPremium directly.
  const [isPremiumChecked, setIsPremiumChecked] = useState(false);
  const [showArchiveBanner, setShowArchiveBanner] = useState(false);


  const [showArchive, setShowArchive] = useState(false);
  const [archiveDate, setArchiveDate] = useState(null);
  const [archiveMode, setArchiveMode] = useState(false);
  const [archivePuzzle, setArchivePuzzle] = useState(null);
  const [showPremiumModal, setShowPremiumModal] = useState(false);
  const [premiumModalReason, setPremiumModalReason] = useState(null);
  const [premiumModalCompare, setPremiumModalCompare] = useState(false);

  // Read synchronously at init time, like activeTab above — the tab<->URL
  // sync effect further down does a pushState to a query-string-free path
  // (e.g. "/movies") on mount, which would silently drop "?code=" before a
  // later effect ever got a chance to read it.
  const [redeemCodeFromUrl] = useState(() => {
    const code = new URLSearchParams(window.location.search).get("code");
    return code ? code.toUpperCase() : "";
  });
  const [showRedeemCodeModal, setShowRedeemCodeModal] = useState(() => !!redeemCodeFromUrl);

  const [showTVArchive, setShowTVArchive] = useState(false);
  const [tvArchiveDate, setTVArchiveDate] = useState(null);
  const [tvArchiveMode, setTVArchiveMode] = useState(false);
  const [tvArchivePuzzle, setTVArchivePuzzle] = useState(null);

  const [todayFinished, setTodayFinished] = useState(false);
  const [archiveAccess, setArchiveAccess] = useState(false);

  const [showReminderPrompt, setShowReminderPrompt] = useState(false);
  // Set only for the welcome-puzzle flow: which puzzle to advance to once
  // the reminder prompt is settled (subscribed, dismissed, or never shown
  // because e.g. they're already subscribed) — see
  // showWelcomeReminderThenAdvance/dismissReminderPrompt below.
  const [advanceAfterReminder, setAdvanceAfterReminder] = useState(null);

  const [showStreakOverlay, setShowStreakOverlay] = useState(false);
  const [overlayStreak, setOverlayStreak] = useState(0);

  const [emailSubmitted, setEmailSubmitted] = useState(false);

  const [hardMode, setHardMode] = useState(() => {
    if (!HARD_MODE_ENABLED) return false;
    try {
      const saved = localStorage.getItem("casted-hard-mode");
      if (!saved) return false;
      const { date, enabled } = JSON.parse(saved);
      return date === new Date().toISOString().slice(0, 10) ? enabled : false;
    } catch { return false; }
  });
  const [gameStarted, setGameStarted] = useState(false);
  const [showHardModeTooltip, setShowHardModeTooltip] = useState(false);

  useEffect(() => {
    if (!puzzle) return;
    try {
      const key = `casted-v2-${puzzle.gameNumber}-${puzzle.date}`;
      const data = JSON.parse(localStorage.getItem(key) || "{}");
      if (data?.status === "won" || data?.status === "lost") {
        setTodayFinished(true);
      }
    } catch {}
  }, [puzzle]);

  // Streak overlay is driven by the server-confirmed streak reported via
  // GameBoard's onStreakConfirmed callback (fired after its own gap-aware
  // /api/stats fetch resolves) — NOT a raw localStorage read. A raw read
  // races the network correction and can show a stale pre-gap streak number
  // (e.g. after skipping several days) even though the Stats modal, which
  // waits for the same fetch, correctly shows the streak already reset to 0.
  function confirmStreakForOverlay(streak, isTvTab, finishedToday) {
    if (finishedToday || isPreviewMode) return;
    try {
      const today = new Date().toISOString().slice(0, 10);
      const shownKey = `casted-streak-overlay-shown-${isTvTab ? "tv" : "movie"}`;
      if (localStorage.getItem(shownKey) === today) return; // already shown today for this tab
      if (streak >= 1) {
        setOverlayStreak(streak);
        setShowStreakOverlay(true);
        localStorage.setItem(shownKey, today);
      }
    } catch {}
  }

  // Consolidated "don't break your streak" reminder: push where the device
  // supports it (silently re-subscribing if permission is already granted,
  // no prompt needed), email everywhere else / as the alternative — one
  // popup instead of two sequential ones.
  function maybeShowReminderPrompt() {
    try {
      if (localStorage.getItem("casted-reminder-subscribed")) return;

      if (isPushSupported() && Notification.permission === "granted") {
        subscribeToPush().then((ok) => {
          if (ok) localStorage.setItem("casted-reminder-subscribed", "1");
        });
        return;
      }

      if (!shouldPromptReminder()) return;
      setTimeout(() => setShowReminderPrompt(true), 2000);
    } catch {}
  }

  // Welcome-puzzle variant of the reminder prompt: a brand-new visitor's
  // whole first session is the welcome puzzle, so this is their only shot
  // at seeing the prompt on day one (the win-gated maybeShowReminderPrompt
  // calls elsewhere never reach them same day). Unlike the normal flow,
  // advancing to today's real puzzle is HELD until the visitor has made a
  // decision on the prompt (subscribed, dismissed, or it never showed at
  // all e.g. already subscribed) -- see dismissReminderPrompt, which every
  // close path in the prompt's JSX routes through.
  function showWelcomeReminderThenAdvance(gameType) {
    const advanceNow = () => {
      if (gameType === "movie") {
        fetchPuzzle("today")
          .then((data) => setPuzzle(data))
          .catch((err) => setError(err.message || "Failed to load puzzle"));
      } else {
        fetchTVPuzzle("today")
          .then((data) => setTvPuzzle({
            ...data,
            movie: { ...data.show, title: data.show.title, year: data.show.year, posterUrl: data.show.posterUrl },
          }))
          .catch((err) => setTvError(err.message || "Failed to load TV puzzle"));
      }
    };

    try {
      if (localStorage.getItem("casted-reminder-subscribed")) { advanceNow(); return; }

      if (isPushSupported() && Notification.permission === "granted") {
        subscribeToPush().then((ok) => {
          if (ok) localStorage.setItem("casted-reminder-subscribed", "1");
          advanceNow();
        });
        return;
      }

      if (!shouldPromptReminder()) { advanceNow(); return; }

      setTimeout(() => {
        setAdvanceAfterReminder(gameType);
        setShowReminderPrompt(true);
      }, 2000);
    } catch {
      advanceNow();
    }
  }

  // Every close path in the reminder prompt's JSX (backdrop dismiss, "No
  // thanks", push subscribe, email success, email dismiss) routes through
  // here instead of calling setShowReminderPrompt(false) directly, so the
  // welcome-puzzle advance (if one's pending) always fires exactly once,
  // right when the visitor actually settles the prompt.
  function dismissReminderPrompt() {
    setShowReminderPrompt(false);
    if (advanceAfterReminder === "movie") {
      fetchPuzzle("today")
        .then((data) => setPuzzle(data))
        .catch((err) => setError(err.message || "Failed to load puzzle"));
    } else if (advanceAfterReminder === "tv") {
      fetchTVPuzzle("today")
        .then((data) => setTvPuzzle({
          ...data,
          movie: { ...data.show, title: data.show.title, year: data.show.year, posterUrl: data.show.posterUrl },
        }))
        .catch((err) => setTvError(err.message || "Failed to load TV puzzle"));
    }
    setAdvanceAfterReminder(null);
  }

  // The 4 archive-date loaders below are the single source of truth for
  // "fetch this historical puzzle and either show it or hit the paywall" —
  // extracted out of ArchiveModal's onSelectDate props so the SAME logic
  // can also be triggered by a static prerendered archive page's "Play this
  // puzzle" link (?mode=<mode>&archiveDate=YYYY-MM-DD, handled by the
  // mount-time effect further below), not just by picking a date inside the
  // modal. Reusing these instead of duplicating fetch+lock-handling logic
  // is what keeps the deep-link path subject to the exact same entitlement
  // gating as clicking through the modal normally.
  async function loadMovieArchiveDate(dateStr) {
    setError("");
    try {
      const data = await fetchPuzzleByDate(dateStr);
      setArchiveDate(dateStr);
      setArchivePuzzle(data);
      setArchiveMode(true);
      setShowArchive(false);
    } catch (err) {
      if (err.locked) { setPremiumModalReason("archive"); setShowPremiumModal(true); setArchiveDate(null); return; }
      setError(err.message || "Failed to load puzzle");
    } finally {
      setLoading(false);
    }
  }

  async function loadTvArchiveDate(dateStr) {
    setTvError("");
    try {
      const data = await fetchTVPuzzle(dateStr);
      setTVArchiveDate(dateStr);
      setTVArchivePuzzle({
        ...data,
        movie: { ...data.show, title: data.show.title, year: data.show.year, posterUrl: data.show.posterUrl },
      });
      setTVArchiveMode(true);
      setShowArchive(false);
    } catch (err) {
      if (err.locked) { setPremiumModalReason("archive"); setShowPremiumModal(true); setTVArchiveDate(null); return; }
      setTvError(err.message || "Failed to load TV puzzle");
    } finally {
      setTvLoading(false);
    }
  }

  async function loadConnectionsArchiveDate(dateStr) {
    setConnectionsError("");
    try {
      const data = await fetchConnectionsPuzzle(dateStr);
      setConnectionsArchiveDate(dateStr);
      setConnectionsArchivePuzzle(data);
      setConnectionsArchiveMode(true);
      setShowConnectionsArchive(false);
    } catch (err) {
      if (err.locked) { setPremiumModalReason("archive"); setShowPremiumModal(true); setConnectionsArchiveDate(null); return; }
      setConnectionsError(err.message || "Failed to load Connections puzzle");
    } finally {
      setConnectionsLoading(false);
    }
  }

  async function loadSixDegreesArchiveDate(dateStr) {
    setSixDegreesError("");
    try {
      const data = await fetchSixDegreesPuzzle(dateStr);
      setSixDegreesArchiveDate(dateStr);
      setSixDegreesArchivePuzzle(data);
      setSixDegreesArchiveMode(true);
      setShowSixDegreesArchive(false);
    } catch (err) {
      if (err.locked) { setPremiumModalReason("archive"); setShowPremiumModal(true); setSixDegreesArchiveDate(null); return; }
      setSixDegreesError(err.message || "Failed to load Six Degrees puzzle");
    } finally {
      setSixDegreesLoading(false);
    }
  }

  // Static archive pages (generateArchivePages.js) link their "Play this
  // puzzle" CTA to /?mode=<mode>&archiveDate=YYYY-MM-DD — this is the ONLY
  // thing that reads that param; nothing inside the live app itself links
  // to it (those pages are crawler/SEO-only entry points, not an in-app
  // "browse the archive by number" feature). Runs once on mount, guarded on
  // hasExplicitEntryIntent already being true (it will be, since a valid
  // `mode` is required for archiveDate to be honored at all).
  useEffect(() => {
    if (!hasExplicitEntryIntent || !pendingArchiveDate) return;

    if (activeTab === "movies") loadMovieArchiveDate(pendingArchiveDate);
    else if (activeTab === "tv") loadTvArchiveDate(pendingArchiveDate);
    else if (activeTab === "connections") loadConnectionsArchiveDate(pendingArchiveDate);
    else if (activeTab === "sixdegrees") loadSixDegreesArchiveDate(pendingArchiveDate);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
  if (activeTab !== "tv" || tvPuzzle) return;
  setTvLoading(true);
  setTvError("");
  fetchTVPuzzle(isBrandNewVisitor ? "welcome" : "today")
    .then(data => {
      // Normalize so GameBoard works unchanged
      setTvPuzzle({
        ...data,
        movie: {
          ...data.show,
          title: data.show.title,
          year: data.show.year,
          posterUrl: data.show.posterUrl,
        },
      });
      if (!isPreviewMode) {
        trackEvent("loaded", {
          gameNumber: data.gameNumber,
          meta: { gameType: "tv" },
        });
      }
      const key = `casted-tv-v2-${data.gameNumber}-${data.date}`;
      const saved = JSON.parse(localStorage.getItem(key) || "{}");
      if (saved?.status === "won" || saved?.status === "lost") setTvTodayFinished(true);
    })
    .catch(err => setTvError(err.message || "Failed to load TV puzzle"))
    .finally(() => setTvLoading(false));
}, [activeTab]);

  useEffect(() => {
    if (activeTab !== "connections" || connectionsPuzzle) return;
    setConnectionsLoading(true);
    setConnectionsError("");
    fetchConnectionsPuzzle("today")
      .then((data) => {
        setConnectionsPuzzle(data);
        if (!isPreviewMode) {
          trackEvent("loaded", { gameNumber: data.gameNumber, meta: { gameType: "connections" } });
        }
      })
      .catch((err) => setConnectionsError(err.message || "Failed to load Connections puzzle"))
      .finally(() => setConnectionsLoading(false));
  }, [activeTab]);

  useEffect(() => {
    if (activeTab !== "sixdegrees" || sixDegreesPuzzle) return;
    setSixDegreesLoading(true);
    setSixDegreesError("");
    fetchSixDegreesPuzzle("today")
      .then((data) => {
        setSixDegreesPuzzle(data);
        if (!isPreviewMode) {
          trackEvent("loaded", { gameNumber: data.gameNumber, meta: { gameType: "sixdegrees" } });
        }
      })
      .catch((err) => setSixDegreesError(err.message || "Failed to load Six Degrees puzzle"))
      .finally(() => setSixDegreesLoading(false));
  }, [activeTab]);

  // NEW: track preview mode (query params)
  const [isPreviewMode, setIsPreviewMode] = useState(false);
  const [hidePreviewBadge, setHidePreviewBadge] = useState(false);
  const [hideHeaderChrome, setHideHeaderChrome] = useState(false);

  useEffect(() => {
    if (activeTab !== "hub" || hasTrackedHubVisit || isPreviewMode) return;
    // The admin analytics dashboard (/analytics) renders in place of the
    // whole app further down, but this effect still runs before that
    // early-return (hooks can't be conditional) — without this check,
    // visiting /analytics with any existing localStorage (activeTab
    // defaults to "hub") would wrongly count as a real hub landing.
    if (typeof window !== "undefined" && window.location.pathname === "/analytics") return;
    setHasTrackedHubVisit(true);
    trackEvent("loaded", { meta: { gameType: "hub" } });
  }, [activeTab, hasTrackedHubVisit, isPreviewMode]);

  // One-time Six Degrees trial/nudge popup (see SixDegreesTrialModal) --
  // evaluated once per visitor on their first real hub landing. Marking
  // casted_sixdeg_trial_prompt_seen happens regardless of the outcome
  // (including "premium player who's already played, so nothing shown")
  // since the point is "don't re-check this every visit," not literally
  // "the popup was shown." isPremium can still be mid-resolution the very
  // first time a brand-new visitor lands here -- same known, accepted
  // timing gap as sixDegreesUnlocked above, not worth extra machinery for.
  useEffect(() => {
    if (activeTab !== "hub" || isPreviewMode) return;
    // Don't stack this on top of the brand-new-visitor "pick a mode" tour --
    // that one opens synchronously on mount, while this one waits on an
    // async premium check, so without this guard a first-time visitor could
    // end up with both open at once (and, worse, accepting the trial here
    // would switch tabs into the puzzle while the other modal stayed open,
    // covering it). Re-runs once the tour closes, so the pitch still shows,
    // just sequenced after instead of layered under/over it.
    if (showWelcomeHubModal) return;
    // Wait for the REAL premium check to resolve (not just isPremium's
    // possibly-stale default) before deciding which variant to show --
    // this only ever runs once per visitor, so getting it wrong the one
    // time it fires (e.g. showing a premium player the free-trial pitch)
    // isn't something a later re-render can quietly correct.
    if (!isPremiumChecked) return;
    if (localStorage.getItem("casted_sixdeg_trial_prompt_seen")) return;
    if (sixDegreesUnlocked || hasSixDegreesTrialToday) return;

    localStorage.setItem("casted_sixdeg_trial_prompt_seen", "1");

    if (isPremium) {
      fetchSixDegreesStats()
        .then((stats) => {
          if (stats?.is_initialized === false) {
            setSixDegreesTrialVariant("nudge");
            setShowSixDegreesTrialModal(true);
          }
        })
        .catch(() => {});
    } else {
      setSixDegreesTrialVariant("trial");
      setShowSixDegreesTrialModal(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, isPreviewMode, isPremiumChecked, showWelcomeHubModal]);

  const isAnalytics =
    typeof window !== "undefined" && window.location.pathname === "/analytics";

  if (isAnalytics) {
    return (
      <div className="app">
        <div className="container">
          <AnalyticsDashboard />
        </div>
      </div>
    );
  }

const isValentinesWeek = (() => {
  const d = puzzle?.puzzle_date || puzzle?.puzzleDate || puzzle?.date;
  if (!d) return false;

  // If d is "YYYY-MM-DD" this is safe and consistent
  const dateStr = String(d).slice(0, 10);

  return dateStr >= "2026-02-12" && dateStr <= "2026-02-16";
})();

  // Handle a "?restoreToken=..." link from the premium restore-access email —
  // independent of the big preview-mode load effect below on purpose, since
  // this only needs to run once on mount and shouldn't be entangled with it.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const restoreToken = params.get("restoreToken");
    if (!restoreToken) return;

    confirmRestore({ token: restoreToken })
      .then(() => {
        markPremium(true);
        alert("Premium restored on this device!");
      })
      .catch((err) => {
        alert(err.message || "This restore link is invalid or has expired.");
      })
      .finally(() => {
        const url = new URL(window.location.href);
        url.searchParams.delete("restoreToken");
        window.history.replaceState({}, "", url.toString());
      });
  }, []);

  // "?code=..." itself is already captured above (at init time, before the
  // tab<->URL sync effect can pushState it away) — this just tidies the
  // address bar afterward, for the cases where that sync effect doesn't
  // touch the URL (e.g. landing on the hub, where the path is already "/").
  useEffect(() => {
    if (!redeemCodeFromUrl) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("code");
    window.history.replaceState({}, "", url.toString());
  }, [redeemCodeFromUrl]);

  useEffect(() => {
    // Don't stack the tutorial on top of a pending device-sync redeem — a
    // brand-new second device (no localStorage yet) would otherwise show
    // both at once, with the tutorial visually covering the redeem modal.
    if (redeemCodeFromUrl) return;
    const seenTutorial = localStorage.getItem("casted_seenTutorial");
    if (!seenTutorial) {
      // A cold, undirected first visit (no deep-link/path telling us what
      // they came for) gets the guided hub pick instead of the generic,
      // whichever-tab-they-happened-to-land-on tutorial — see
      // WelcomeHubModal. Anyone who arrived with a real path/?mode= already
      // knows what they want, so the old per-mode tutorial still applies.
      if (isBrandNewVisitor && !hasExplicitEntryIntent) {
        setShowWelcomeHubModal(true);
      } else {
        setShowHowToPlay(true);
      }
      localStorage.setItem("casted_seenTutorial", "1");
    }

    setLoading(true);
    setError("");

    const params = new URLSearchParams(window.location.search);
    const previewDate = params.get("previewDate");   // YYYY-MM-DD
    const previewGame = params.get("previewGame");   // number
    const previewTVDate = params.get("previewTVDate");   // ← add
    const previewTVGame = params.get("previewTVGame");   // ← add
    const previewConnectionsDate = params.get("previewConnectionsDate");
    const previewConnectionsGame = params.get("previewConnectionsGame");
    const previewSixDegreesDate = params.get("previewSixDegreesDate");
    const previewSixDegreesGame = params.get("previewSixDegreesGame");
    // Flag preview mode with badge
    const previewActive = !!(previewDate || previewGame || previewTVDate || previewTVGame || previewConnectionsDate || previewConnectionsGame || previewSixDegreesDate || previewSixDegreesGame);
    setIsPreviewMode(previewActive);

    // NEW: tell api.js we are in preview (disables tracking globally)
    setPreviewMode(previewActive);

    async function load() {
      try {

        if (previewActive) {
          // Admin preview mode (mobile-friendly)
          let key = getAdminKey();
          if (!key) {
            key = window.prompt("Enter admin key to preview puzzles:");
            if (!key) throw new Error("Admin key required");
            setAdminKey(key);
          }

          // TV preview
          if (previewTVDate || previewTVGame) {
            const data = await fetchAdminTVPuzzle({
              date: previewTVDate || undefined,
              gameNumber: previewTVGame ? Number(previewTVGame) : undefined,
              adminKey: key,
            });
            // Normalize same as regular TV load
            setTvPuzzle({
              ...data,
              movie: {
                id: data.movie?.id,
                title: data.movie?.title,
                year: data.movie?.year,
                posterUrl: data.movie?.posterUrl,
              },
            });
            // Switch to TV tab automatically
            setActiveTab("tv");
            return;
          }

          // Connections preview
          if (previewConnectionsDate || previewConnectionsGame) {
            const data = await fetchAdminConnectionsPuzzle({
              date: previewConnectionsDate || undefined,
              gameNumber: previewConnectionsGame ? Number(previewConnectionsGame) : undefined,
              adminKey: key,
            });
            setConnectionsPuzzle(data);
            setActiveTab("connections");
            return;
          }

          // Six Degrees preview
          if (previewSixDegreesDate || previewSixDegreesGame) {
            const data = await fetchAdminSixDegreesPuzzle({
              date: previewSixDegreesDate || undefined,
              gameNumber: previewSixDegreesGame ? Number(previewSixDegreesGame) : undefined,
              adminKey: key,
            });
            setSixDegreesPuzzle(data);
            setActiveTab("sixdegrees");
            return;
          }

          const data = await fetchAdminPuzzle({
            date: previewDate || undefined,
            gameNumber: previewGame ? Number(previewGame) : undefined,
            adminKey: key,
          });

          setPuzzle(data);
          // Optionally skip analytics during admin preview:
          // trackEvent("loaded", { gameNumber: data.gameNumber });
          return;
        }

        // Normal daily flow
        // Normal daily flow
      const data = await fetchPuzzle(isBrandNewVisitor ? "welcome" : "today");
      setPuzzle(data);

      // Check access flags early at App level
      const remote = await fetchRemoteStats();
      if (remote?.archive_access) setArchiveAccess(true);
      markPremium(!!remote?.premium);

      if (!isPreviewMode) {
        trackEvent("loaded", {
          gameNumber: data.gameNumber,
          meta: { gameType: "movie" },
        });
      }
      reconcileCareerStatsIfNeeded();
      } catch (err) {
        setError(err.message || "Failed to load puzzle");
      } finally {
        setLoading(false);
      }
    }

    load();
  }, []);

  const hasTitleBadge =
    (isPreviewMode && !hidePreviewBadge) ||
    (activeTab === "movies" && archiveMode) ||
    (activeTab === "tv" && tvArchiveMode) ||
    (activeTab === "connections" && connectionsArchiveMode) ||
    (activeTab === "sixdegrees" && sixDegreesArchiveMode) ||
    (activeTab === "movies" && !archiveMode && puzzle?.isWelcome) ||
    (activeTab === "tv" && !tvArchiveMode && tvPuzzle?.isWelcome);

  return (
   <div className={ "app" + (activeTab === "hub" ? " mode-hub" : activeTab === "tv" ? " mode-tv" : activeTab === "connections" ? " mode-connections" : activeTab === "sixdegrees" ? " mode-sixdegrees" : " mode-movies") + (isValentinesWeek ? " valentines" : "") + (hideHeaderChrome && isPreviewMode ? " hide-chrome" : "")}>
      {activeTab === "sixdegrees" && <SandTrickle fullPage />}
      {showSandTransition && <SandTransition onDone={() => setShowSandTransition(false)} />}
      <div className="orientation-overlay">
        <div className="orientation-card">
          <p className="orientation-title">Rotate your device</p>
          <p className="orientation-text">
            CASTME is best played in <strong>portrait</strong> mode.
          </p>
        </div>
      </div>

      <div className="container">
      <header className="header">
      <div className="header-top">
      <div className="header-actions-left">
        {activeTab !== "hub" && (
          <button
            type="button"
            className="icon-button hub-back-btn"
            aria-label="Back to hub"
            onClick={() => setActiveTab("hub")}
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" style={{ display: "block" }}>
              <polyline points="10,3 5,8 10,13" />
            </svg>
            Hub
          </button>
        )}
      </div>
      <div className="title-row">
        <h1 className={hasTitleBadge ? "title-badge-glow" : undefined}>
          {activeTab === "movies"
            ? "MOVIES"
            : activeTab === "tv"
            ? "TV"
            : activeTab === "connections"
            ? (
              <>
                <span className="title-full">CONNECTIONS</span>
                <span className="title-short">CONNECT</span>
              </>
            )
            : activeTab === "sixdegrees"
            ? (
              <>
                <span className="title-full">SIX DEGREES</span>
                <span className="title-short">6°</span>
              </>
            )
            : "CASTME"}
        </h1>
        {activeTab !== "hub" && (activeTab === "tv"
          ? (tvArchiveMode ? tvArchivePuzzle : tvPuzzle)
          : activeTab === "connections"
          ? (connectionsArchiveMode ? connectionsArchivePuzzle : connectionsPuzzle)
          : activeTab === "sixdegrees"
          ? (sixDegreesArchiveMode ? sixDegreesArchivePuzzle : sixDegreesPuzzle)
          : (archiveMode ? archivePuzzle : puzzle)
        ) && !(activeTab === "movies" && !archiveMode && puzzle?.isWelcome) && !(activeTab === "tv" && !tvArchiveMode && tvPuzzle?.isWelcome) && (
          <span className="game-number">
            #{(activeTab === "tv"
              ? (tvArchiveMode ? tvArchivePuzzle : tvPuzzle)
              : activeTab === "connections"
              ? (connectionsArchiveMode ? connectionsArchivePuzzle : connectionsPuzzle)
              : activeTab === "sixdegrees"
              ? (sixDegreesArchiveMode ? sixDegreesArchivePuzzle : sixDegreesPuzzle)
              : (archiveMode ? archivePuzzle : puzzle)
            ).gameNumber}
          </span>
        )}
        {isPreviewMode && !hidePreviewBadge && (
          <span className="preview-badge" title="Admin preview">
            Preview mode
          </span>
        )}
        {activeTab === "movies" && archiveMode && (
          <span className="preview-badge" title="Archive puzzle">
            Archive
          </span>
        )}
        {activeTab === "tv" && tvArchiveMode && (
          <span className="preview-badge" title="Archive puzzle">
            Archive
          </span>
        )}
        {activeTab === "connections" && connectionsArchiveMode && (
          <span className="preview-badge" title="Archive puzzle">
            Archive
          </span>
        )}
        {activeTab === "sixdegrees" && sixDegreesArchiveMode && (
          <span className="preview-badge" title="Archive puzzle">
            Archive
          </span>
        )}
        {activeTab === "movies" && !archiveMode && puzzle?.isWelcome && (
          <span className="preview-badge" title="A hand-picked first puzzle to get you started">
            Welcome puzzle
          </span>
        )}
        {activeTab === "tv" && !tvArchiveMode && tvPuzzle?.isWelcome && (
          <span className="preview-badge" title="A hand-picked first puzzle to get you started">
            Welcome puzzle
          </span>
        )}
      </div>
        {activeTab === "hub" && (
          <div className="header-actions">
            {isPremium ? (
              <button
                type="button"
                className="icon-button"
                aria-label="Manage CastMe Premium"
                title="Manage CastMe Premium"
                onClick={() => { setPremiumModalReason(null); setShowPremiumModal(true); }}
                style={{ color: "#fbbf24", borderColor: "#fbbf24" }}
              >
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{ display: "block" }}>
                  <polyline points="2,6 5,9 8,4 11,9 14,6 13,12 3,12 2,6" />
                </svg>
              </button>
            ) : (
              <button
                type="button"
                className="hub-subscribe-btn"
                onClick={() => { setPremiumModalReason(null); setPremiumModalCompare(true); setShowPremiumModal(true); }}
              >
                <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{ display: "block" }}>
                  <polyline points="2,6 5,9 8,4 11,9 14,6 13,12 3,12 2,6" />
                </svg>
                Premium
              </button>
            )}
          </div>
        )}
        {activeTab !== "hub" && (
          <div className="header-actions">
            <button
              type="button"
              className="icon-button"
              aria-label={isPremium ? "Manage CastMe Premium" : "Unlock CastMe Premium"}
              title={isPremium ? "Manage CastMe Premium" : "Unlock CastMe Premium"}
              onClick={() => { setPremiumModalReason(null); setShowPremiumModal(true); }}
              style={{
                color: isPremium ? "#fbbf24" : "#6366f1",
                borderColor: isPremium ? "#fbbf24" : "#6366f1",
              }}
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{ display: "block" }}>
                <polyline points="2,6 5,9 8,4 11,9 14,6 13,12 3,12 2,6" />
              </svg>
            </button>
            {HARD_MODE_ENABLED && isPremium && !todayFinished && !archiveMode && activeTab === "movies" && (
              <div style={{ position: "relative" }}
                onMouseEnter={() => { if (gameStarted) setShowHardModeTooltip(true); }}
                onMouseLeave={() => setShowHardModeTooltip(false)}
              >
                <button
                 onClick={() => {
                  if (gameStarted) return;
                  setHardMode(v => {
                    const next = !v;
                    try {
                      localStorage.setItem("casted-hard-mode", JSON.stringify({
                        date: new Date().toISOString().slice(0, 10),
                        enabled: next,
                      }));
                    } catch {}
                    return next;
                  });
                }}
                className="icon-button"
                style={{
                  border: `1.5px solid ${hardMode ? "#f59e0b" : "rgba(255,255,255,0.15)"}`,
                  background: hardMode ? "rgba(245,158,11,0.15)" : "transparent",
                  color: hardMode ? "#f59e0b" : gameStarted ? "rgba(255,255,255,0.3)" : "inherit",
                  cursor: gameStarted ? "default" : "pointer",
                  fontWeight: "700",
                  fontSize: "0.85rem",
                  opacity: gameStarted ? 0.5 : 1,
                }}
                >
                  H
                </button>
                {showHardModeTooltip && gameStarted && (
                  <div style={{
                    position: "absolute",
                    top: "calc(100% + 8px)",
                    right: 0,
                    background: "#020617",
                    color: "#e5e7eb",
                    padding: "0.4rem 0.6rem",
                    borderRadius: "999px",
                    fontSize: "0.75rem",
                    whiteSpace: "nowrap",
                    boxShadow: "0 10px 25px rgba(15,23,42,0.9)",
                    border: "1px solid rgba(148,163,184,0.85)",
                    zIndex: 999,
                  }}>
                    Must be set before the puzzle starts
                  </div>
                )}
              </div>
            )}
            <button
              type="button"
              className="icon-button"
              onClick={() => setShowHowToPlay(true)}
              aria-label="How to play"
            >
              ?
            </button>
          </div>
        )}
      </div>
        {activeTab === "hub" ? (
          <p className="subtitle">
            {new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}
            <br />
            Pick a puzzle to play today.
          </p>
        ) : (
          <p className="subtitle">
            {activeTab === "tv"
              ? "Guess the TV show from its cast."
              : activeTab === "connections"
              ? ((connectionsArchiveMode ? connectionsArchivePuzzle : connectionsPuzzle)?.gameType === "tv"
                  ? "Group the cast by the show they shared."
                  : "Group the cast by the movie they shared.")
              : activeTab === "sixdegrees"
              ? "Connect two actors through shared films."
              : "Guess the movie from its cast."}
          </p>
        )}
      </header>

{/* Hub */}
{activeTab === "hub" && (
  <GameHub
    lockedGameIds={sixDegreesUnlocked || isPremium || hasSixDegreesTrialToday ? [] : ["sixdegrees"]}
    onSelectLocked={() => setShowSixDegreesTeaser(true)}
    onVoteSixDegrees={() => setShowSixDegreesTeaser(true)}
    onOpenFeedback={() => setShowFeedbackBoard(true)}
    onSelectGame={(mode) => setActiveTab(mode)}
    onSelectArchive={(mode) => {
      // Six Degrees isn't on the same "recent days free, older days
      // paywalled" model as the other three archives -- freemium gets
      // exactly one puzzle (today's) plus voting, full stop. No browsing
      // the archive list at all, so this gates BEFORE the archive modal
      // ever opens, unlike movies/tv/connections which gate per-date
      // once a locked puzzle is actually picked (see the `err.locked`
      // handlers below).
      if (mode === "sixdegrees" && !isPremium && !sixDegreesUnlocked) {
        setPremiumModalReason("archive");
        setShowPremiumModal(true);
        return;
      }
      setActiveTab(mode);
      if (mode === "connections") setShowConnectionsArchive(true);
      else if (mode === "sixdegrees") setShowSixDegreesArchive(true);
      else setShowArchive(true);
    }}
  />
)}

{/* Movies tab */}
{activeTab === "movies" && (
  <>
    {loading && !error && (
      <>
        <GameSkeleton />
        <p className="status">Loading today&apos;s puzzle…</p>
      </>
    )}
    {error && <p className="status error">{error}</p>}
    {archiveMode && archivePuzzle && (
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px 14px", marginBottom: "8px", borderRadius: "10px", background: "rgba(99, 102, 241, 0.1)", border: "1.5px solid rgba(99, 102, 241, 0.3)", fontSize: "13px" }}>
        <span style={{ opacity: 0.8 }}>Playing <strong>#{archivePuzzle.gameNumber}</strong> · {archivePuzzle.date?.slice(0, 10)}</span>
        <button onClick={() => { setArchiveMode(false); setArchivePuzzle(null); setArchiveDate(null); }} style={{ background: "none", border: "none", cursor: "pointer", color: "inherit", fontSize: "13px", fontWeight: "600", padding: 0, opacity: 0.9 }}>
          Back to today →
        </button>
      </div>
    )}
    {archiveMode && archivePuzzle && !loading && !error && (
      <GameBoard
        key={`archive-${archivePuzzle.gameNumber}-${archivePuzzle.date}`}
        puzzle={archivePuzzle}
        isArchiveMode={true}
        isPremium={isPremium}
        isPreviewMode={isPreviewMode}
        onGameFinished={() => setTodayFinished(true)}
        onPremium={() => markPremium(true)}
        onRequestPremium={(reason) => { setPremiumModalReason(reason); setShowPremiumModal(true); }}
        onArchiveAccess={() => setArchiveAccess(true)}
        onOpenArchive={() => setShowArchive(true)}
        onSwitchMode={() => setActiveTab("hub")}
        hidePreviewBadge={hidePreviewBadge}
        setHidePreviewBadge={setHidePreviewBadge}
        hideHeaderChrome={hideHeaderChrome}
        setHideHeaderChrome={setHideHeaderChrome}
      />
    )}
    {!archiveMode && puzzle && !loading && !error && (
      <GameBoard
        key={`${puzzle.gameNumber}-${puzzle.date}`}
        puzzle={puzzle}
        isArchiveMode={false}
        isPremium={isPremium}
        isPreviewMode={isPreviewMode}
        isHardMode={hardMode}
        isWelcomeMode={!!puzzle?.isWelcome}
        onPremium={() => markPremium(true)}
        onRequestPremium={(reason) => { setPremiumModalReason(reason); setShowPremiumModal(true); }}
        onGameFinished={(result, meta) => {
          if (puzzle?.isWelcome) {
            trackEvent("welcome_puzzle_result", {
              gameNumber: puzzle.gameNumber,
              meta: { gameType: "movie", result },
            });
            // Practice puzzle done (win or lose) -- the reminder prompt
            // shows 2s later (baked into showWelcomeReminderThenAdvance),
            // and only THEN do we hand them today's real puzzle, gated on
            // them actually settling the prompt (see dismissReminderPrompt).
            // A brand-new visitor's whole first session is this welcome
            // puzzle -- the win-gated prompt further below never reaches
            // them otherwise (they'd have to finish AND win the real
            // puzzle too, same day).
            showWelcomeReminderThenAdvance("movie");
            return;
          }

          setTodayFinished(true);

          if (result !== "won") return;

          const showingArchiveBanner = !meta?.hasPlayedArchive && !localStorage.getItem("castme-archive-intro-dismissed");
          if (showingArchiveBanner) {
            setTimeout(() => setShowArchiveBanner(true), 2000);
            setTimeout(() => maybeShowReminderPrompt(), 6000);
          } else {
            maybeShowReminderPrompt();
          }
        }}
        onArchiveAccess={() => setArchiveAccess(true)}
        onOpenArchive={() => setShowArchive(true)}
        onSwitchMode={() => setActiveTab("hub")}
        onStreakConfirmed={(streak) => confirmStreakForOverlay(streak, false, todayFinished)}
        onFirstGuess={() => setGameStarted(true)}
        hidePreviewBadge={hidePreviewBadge}
        setHidePreviewBadge={setHidePreviewBadge}
        hideHeaderChrome={hideHeaderChrome}
        setHideHeaderChrome={setHideHeaderChrome}
      />
    )}
  </>
)}

{/* TV Shows tab */}
{activeTab === "tv" && (
  <>
    {tvLoading && (
      <>
        <GameSkeleton />
        <p className="status">Loading today&apos;s TV puzzle…</p>
      </>
    )}
    {tvError && <p className="status error">{tvError}</p>}
    {tvArchiveMode && tvArchivePuzzle && (
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px 14px", marginBottom: "8px", borderRadius: "10px", background: "rgba(99, 102, 241, 0.1)", border: "1.5px solid rgba(99, 102, 241, 0.3)", fontSize: "13px" }}>
        <span style={{ opacity: 0.8 }}>Playing <strong>#{tvArchivePuzzle.gameNumber}</strong> · {(tvArchivePuzzle.puzzle_date || tvArchivePuzzle.date)?.slice(0, 10)}</span>
        <button onClick={() => { setTVArchiveMode(false); setTVArchivePuzzle(null); setTVArchiveDate(null); }} style={{ background: "none", border: "none", cursor: "pointer", color: "inherit", fontSize: "13px", fontWeight: "600", padding: 0, opacity: 0.9 }}>
          Back to today →
        </button>
      </div>
    )}
    {tvArchiveMode && tvArchivePuzzle && !tvLoading && !tvError && (
      <GameBoard
        key={`tv-archive-${tvArchivePuzzle.gameNumber}-${tvArchivePuzzle.puzzle_date || tvArchivePuzzle.date}`}
        puzzle={tvArchivePuzzle}
        isArchiveMode={true}
        isPremium={isPremium}
        isPreviewMode={isPreviewMode}
        isHardMode={false}
        storagePrefix="casted-tv-v2"
        onGameFinished={() => {}}
        onPremium={() => markPremium(true)}
        onRequestPremium={(reason) => { setPremiumModalReason(reason); setShowPremiumModal(true); }}
        onArchiveAccess={() => {}}
        onOpenArchive={() => setShowArchive(true)}
        onSwitchMode={() => setActiveTab("hub")}
        onFirstGuess={() => {}}
        hidePreviewBadge={hidePreviewBadge}
        setHidePreviewBadge={setHidePreviewBadge}
        hideHeaderChrome={hideHeaderChrome}
        setHideHeaderChrome={setHideHeaderChrome}
      />
    )}
    {!tvArchiveMode && tvPuzzle && !tvLoading && !tvError && (
      <GameBoard
        key={`tv-${tvPuzzle.gameNumber}-${tvPuzzle.date}`}
        puzzle={tvPuzzle}
        isArchiveMode={false}
        isPremium={isPremium}
        isPreviewMode={isPreviewMode}
        isHardMode={false}
        isWelcomeMode={!!tvPuzzle?.isWelcome}
        storagePrefix="casted-tv-v2"
        onGameFinished={(result, meta) => {
          if (tvPuzzle?.isWelcome) {
            trackEvent("welcome_puzzle_result", {
              gameNumber: tvPuzzle.gameNumber,
              meta: { gameType: "tv", result },
            });
            // Same reasoning/flow as the movie welcome-puzzle branch above:
            // reminder prompt shows 2s later, and today's real TV puzzle
            // only loads once they've settled it.
            showWelcomeReminderThenAdvance("tv");
            return;
          }

          setTvTodayFinished(true);

          if (result !== "won") return;

          const showingArchiveBanner = !meta?.hasPlayedArchive && !localStorage.getItem("castme-archive-intro-dismissed");
          if (showingArchiveBanner) {
            setTimeout(() => setShowArchiveBanner(true), 2000);
            setTimeout(() => maybeShowReminderPrompt(), 6000);
          } else {
            maybeShowReminderPrompt();
          }
        }}
        onPremium={() => markPremium(true)}
        onRequestPremium={(reason) => { setPremiumModalReason(reason); setShowPremiumModal(true); }}
        onArchiveAccess={() => {}}
        onOpenArchive={() => setShowArchive(true)}
        onSwitchMode={() => setActiveTab("hub")}
        onStreakConfirmed={(streak) => confirmStreakForOverlay(streak, true, tvTodayFinished)}
        onFirstGuess={() => {}}
        hidePreviewBadge={hidePreviewBadge}
        setHidePreviewBadge={setHidePreviewBadge}
        hideHeaderChrome={hideHeaderChrome}
        setHideHeaderChrome={setHideHeaderChrome}
      />
    )}
  </>
)}

{/* Connections tab */}
{activeTab === "connections" && (
  <>
    {connectionsLoading && (
      <>
        <GameSkeleton />
        <p className="status">Loading today&apos;s Connections puzzle…</p>
      </>
    )}
    {connectionsError && <p className="status error">{connectionsError}</p>}
    {connectionsArchiveMode && connectionsArchivePuzzle && (
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px 14px", marginBottom: "8px", borderRadius: "10px", background: "rgba(99, 102, 241, 0.1)", border: "1.5px solid rgba(99, 102, 241, 0.3)", fontSize: "13px" }}>
        <span style={{ opacity: 0.8 }}>Playing <strong>#{connectionsArchivePuzzle.gameNumber}</strong> · {connectionsArchivePuzzle.date?.slice(0, 10)}</span>
        <button onClick={() => { setConnectionsArchiveMode(false); setConnectionsArchivePuzzle(null); setConnectionsArchiveDate(null); }} style={{ background: "none", border: "none", cursor: "pointer", color: "inherit", fontSize: "13px", fontWeight: "600", padding: 0, opacity: 0.9 }}>
          Back to today →
        </button>
      </div>
    )}
    {connectionsArchiveMode && connectionsArchivePuzzle && !connectionsLoading && !connectionsError && (
      <ConnectionsBoard
        key={`connections-archive-${connectionsArchivePuzzle.gameNumber}`}
        puzzle={connectionsArchivePuzzle}
        isArchiveMode={true}
        isPreviewMode={isPreviewMode}
        hidePreviewBadge={hidePreviewBadge}
        setHidePreviewBadge={setHidePreviewBadge}
        hideHeaderChrome={hideHeaderChrome}
        setHideHeaderChrome={setHideHeaderChrome}
        onGameFinished={() => {}}
        onOpenArchive={() => setShowConnectionsArchive(true)}
      />
    )}
    {!connectionsArchiveMode && connectionsPuzzle && !connectionsLoading && !connectionsError && (
      <ConnectionsBoard
        key={`connections-${connectionsPuzzle.gameNumber}`}
        puzzle={connectionsPuzzle}
        isArchiveMode={false}
        isPreviewMode={isPreviewMode}
        hidePreviewBadge={hidePreviewBadge}
        setHidePreviewBadge={setHidePreviewBadge}
        hideHeaderChrome={hideHeaderChrome}
        setHideHeaderChrome={setHideHeaderChrome}
        onGameFinished={(result) => {
          if (result !== "won") return;
          maybeShowReminderPrompt();
        }}
        onOpenArchive={() => setShowConnectionsArchive(true)}
        onSwitchMode={() => setActiveTab("hub")}
      />
    )}
  </>
)}

{/* Six Degrees tab */}
{activeTab === "sixdegrees" && (
  <>
    {sixDegreesLoading && (
      <>
        <GameSkeleton />
        <p className="status">Loading today&apos;s Six Degrees puzzle…</p>
      </>
    )}
    {sixDegreesError && <p className="status error">{sixDegreesError}</p>}
    {sixDegreesArchiveMode && sixDegreesArchivePuzzle && (
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px 14px", marginBottom: "8px", borderRadius: "10px", background: "rgba(99, 102, 241, 0.1)", border: "1.5px solid rgba(99, 102, 241, 0.3)", fontSize: "13px" }}>
        <span style={{ opacity: 0.8 }}>Playing <strong>#{sixDegreesArchivePuzzle.gameNumber}</strong> · {sixDegreesArchivePuzzle.date?.slice(0, 10)}</span>
        <button onClick={() => { setSixDegreesArchiveMode(false); setSixDegreesArchivePuzzle(null); setSixDegreesArchiveDate(null); }} style={{ background: "none", border: "none", cursor: "pointer", color: "inherit", fontSize: "13px", fontWeight: "600", padding: 0, opacity: 0.9 }}>
          Back to today →
        </button>
      </div>
    )}
    {sixDegreesArchiveMode && sixDegreesArchivePuzzle && !sixDegreesLoading && !sixDegreesError && (
      <SixDegreesBoard
        key={`sixdegrees-archive-${sixDegreesArchivePuzzle.gameNumber}`}
        puzzle={sixDegreesArchivePuzzle}
        isArchiveMode={true}
        isPreviewMode={isPreviewMode}
        hidePreviewBadge={hidePreviewBadge}
        setHidePreviewBadge={setHidePreviewBadge}
        hideHeaderChrome={hideHeaderChrome}
        setHideHeaderChrome={setHideHeaderChrome}
        onGameFinished={() => {}}
        onOpenArchive={() => setShowSixDegreesArchive(true)}
      />
    )}
    {!sixDegreesArchiveMode && sixDegreesPuzzle && !sixDegreesLoading && !sixDegreesError && (
      <SixDegreesBoard
        key={`sixdegrees-${sixDegreesPuzzle.gameNumber}`}
        puzzle={sixDegreesPuzzle}
        isArchiveMode={false}
        isPreviewMode={isPreviewMode}
        hidePreviewBadge={hidePreviewBadge}
        setHidePreviewBadge={setHidePreviewBadge}
        hideHeaderChrome={hideHeaderChrome}
        setHideHeaderChrome={setHideHeaderChrome}
        onGameFinished={(result) => {
          if (result !== "won") return;
          // Ask every player to vote exactly once, the first time they
          // ever finish a Six Degrees game -- whether that's a free-trial
          // player who just used their one day-pass, or a Premium/Early
          // Access player completing their very first game. Gated on a
          // single "seen" flag rather than premium/trial state so it fires
          // once regardless of which path got them in, and never again on
          // a Start Over replay. Mutually exclusive with the streak-
          // reminder popup on THIS event -- both are fixed full-screen
          // overlays, and the reminder's own 2s setTimeout would otherwise
          // land on top of the vote modal and block its buttons. The vote
          // ask only ever needs this one shot; the reminder can still fire
          // on a later Six Degrees win once voting is out of the way.
          if (!localStorage.getItem("casted_sixdeg_vote_prompt_seen")) {
            localStorage.setItem("casted_sixdeg_vote_prompt_seen", "1");
            setShowSixDegreesTeaser(true);
          } else {
            maybeShowReminderPrompt();
          }
        }}
        onOpenArchive={() => setShowSixDegreesArchive(true)}
        onSwitchMode={() => setActiveTab("hub")}
      />
    )}
  </>
)}
      </div>


      {showArchiveBanner && (
        <div
          style={{
            position: "fixed", inset: 0, zIndex: 999,
            background: "rgba(0,0,0,0.75)",
            display: "flex", alignItems: "center", justifyContent: "center",
            padding: "24px",
          }}
          onClick={() => {
            localStorage.setItem("castme-archive-intro-dismissed", "1");
            setShowArchiveBanner(false);
          }}
        >
          <div
            onClick={e => e.stopPropagation()}
            style={{
              background: "#0f172a",
              border: "1.5px solid rgba(99,102,241,0.5)",
              borderRadius: "20px",
              padding: "28px 24px",
              width: "min(360px, 92vw)",
              display: "flex", flexDirection: "column", alignItems: "center",
              gap: "16px", textAlign: "center",
            }}
          >
            <div style={{ fontSize: "2.5rem" }}>🗂️</div>
            <div style={{ fontSize: "1.1rem", fontWeight: "700", lineHeight: 1.3 }}>
              The archive is available!
            </div>
            <div style={{ fontSize: "0.85rem", opacity: 0.65, lineHeight: 1.6 }}>
              Play past puzzles you missed — tap the archive icon at the top anytime.
            </div>
            <button
              onClick={() => {
                localStorage.setItem("castme-archive-intro-dismissed", "1");
                setShowArchiveBanner(false);
                setShowArchive(true);
              }}
              style={{
                width: "100%", padding: "14px",
                background: "#6366f1", color: "#fff",
                border: "none", borderRadius: "12px",
                fontWeight: "700", fontSize: "1rem", cursor: "pointer",
              }}
            >
              Try it now
            </button>
            <button
              onClick={() => {
                localStorage.setItem("castme-archive-intro-dismissed", "1");
                setShowArchiveBanner(false);
              }}
              style={{
                background: "none", border: "none", color: "inherit",
                opacity: 0.4, fontSize: "0.8rem", cursor: "pointer", padding: "4px",
              }}
            >
              No thanks
            </button>
          </div>
        </div>
      )}

      {showReminderPrompt && !emailSubmitted && (
        <div
          style={{
            position: "fixed", inset: 0, zIndex: 999,
            background: "rgba(0,0,0,0.75)",
            display: "flex", alignItems: "center", justifyContent: "center",
            padding: "24px",
          }}
          onClick={() => {
            localStorage.setItem("casted-reminder-dismissed-count",
              String(Number(localStorage.getItem("casted-reminder-dismissed-count") || 0) + 1)
            );
            dismissReminderPrompt();
          }}
        >
          <div
            onClick={e => e.stopPropagation()}
            style={{
              background: "#0f172a",
              border: "1.5px solid rgba(99,102,241,0.5)",
              borderRadius: "20px",
              padding: "28px 24px",
              width: "min(360px, 92vw)",
              display: "flex", flexDirection: "column", alignItems: "center",
              gap: "16px", textAlign: "center",
            }}
          >
            <div style={{ fontSize: "2.5rem" }}>🔥</div>
            <div style={{ fontSize: "1.1rem", fontWeight: "700", lineHeight: 1.3 }}>
              Don't break your streak
            </div>
            <div style={{ fontSize: "0.85rem", opacity: 0.65, lineHeight: 1.6 }}>
              Get reminded when tomorrow's puzzle drops so you never miss a day.
            </div>
            {isPushSupported() && (
              <>
                <button
                  onClick={async () => {
                    const ok = await subscribeToPush();
                    if (ok) localStorage.setItem("casted-reminder-subscribed", "1");
                    dismissReminderPrompt();
                  }}
                  style={{
                    width: "100%", padding: "14px",
                    background: "#6366f1", color: "#fff",
                    border: "none", borderRadius: "12px",
                    fontWeight: "700", fontSize: "1rem", cursor: "pointer",
                  }}
                >
                  🔔 Notify me tomorrow
                </button>
                <div style={{ fontSize: "0.72rem", opacity: 0.4 }}>or get a daily email instead</div>
              </>
            )}
            <EmailCaptureForm
              onSuccess={() => {
                localStorage.setItem("casted-reminder-subscribed", "1");
                setEmailSubmitted(true);
                setTimeout(() => dismissReminderPrompt(), 2000);
              }}
              onDismiss={() => {
                localStorage.setItem("casted-reminder-dismissed-count",
                  String(Number(localStorage.getItem("casted-reminder-dismissed-count") || 0) + 1)
                );
                dismissReminderPrompt();
              }}
            />
          </div>
        </div>
      )}

      <PremiumModal
        isOpen={showPremiumModal}
        onClose={() => { setShowPremiumModal(false); setPremiumModalCompare(false); }}
        isPremium={isPremium}
        reason={premiumModalReason}
        startView={premiumModalCompare ? "compare" : "plans"}
      />

      {showRedeemCodeModal && (
        <RedeemCodeModal
          initialCode={redeemCodeFromUrl}
          onClose={() => setShowRedeemCodeModal(false)}
          onRedeemed={() => {
            setShowRedeemCodeModal(false);
            window.location.reload();
          }}
        />
      )}

      {showStreakOverlay && (
        <div
          className="streak-overlay"
          onClick={() => setShowStreakOverlay(false)}
        >
          <div className="streak-overlay-inner">
            <div className="streak-overlay-card">
              <div className="streak-overlay-flame">🔥</div>
              <div className="streak-overlay-number">{overlayStreak}</div>
              <div className="streak-overlay-label">day streak</div>
              <div className="streak-overlay-sub">
                {overlayStreak >= 30 ? "You're a legend." :
                overlayStreak >= 14 ? "Two weeks strong." :
                overlayStreak >= 7  ? "One week. Don't stop now." :
                                      "Don't break it."}
              </div>
            </div>
            <button
              className="streak-overlay-btn"
              onClick={(e) => { e.stopPropagation(); setShowStreakOverlay(false); }}
            >
              Let's go →
            </button>
          </div>
        </div>
      )}

      <HowToPlayModal
        isOpen={showHowToPlay}
        onClose={() => setShowHowToPlay(false)}
        isTV={activeTab === "tv"}
        isConnections={activeTab === "connections"}
        isSixDegrees={activeTab === "sixdegrees"}
      />

      <WelcomeHubModal
        isOpen={showWelcomeHubModal}
        onClose={() => setShowWelcomeHubModal(false)}
        onSelectMode={(mode) => {
          setShowWelcomeHubModal(false);
          setActiveTab(mode);
        }}
      />

      <SixDegreesTeaserModal
        isOpen={showSixDegreesTeaser}
        onClose={() => setShowSixDegreesTeaser(false)}
      />

      <FeedbackBoard
        isOpen={showFeedbackBoard}
        onClose={() => setShowFeedbackBoard(false)}
      />

      <SixDegreesTrialModal
        isOpen={showSixDegreesTrialModal}
        variant={sixDegreesTrialVariant}
        onClose={declineSixDegreesTrial}
        onAccept={acceptSixDegreesTrial}
      />

      {/* Update your ArchiveModal call */}
      <ArchiveModal
        isOpen={showArchive}
        onClose={() => setShowArchive(false)}
        currentDate={activeTab === "tv" ? tvArchiveDate : archiveDate}
        fetchFn={activeTab === "tv" ? fetchTVArchive : fetchArchive}
        storagePrefix={activeTab === "tv" ? "casted-tv-v2" : "casted-v2"}
        todayIncomplete={!getTodayLocalStatus(activeTab === "tv" ? "casted-tv-v2" : "casted-v2")}
        onSelectDate={(dateStr) => (activeTab === "tv" ? loadTvArchiveDate(dateStr) : loadMovieArchiveDate(dateStr))}
      />

      <ArchiveModal
        isOpen={showConnectionsArchive}
        onClose={() => setShowConnectionsArchive(false)}
        currentDate={connectionsArchiveDate}
        fetchFn={fetchConnectionsArchive}
        storagePrefix="casted-connections-v1"
        todayIncomplete={!getTodayLocalStatus("casted-connections-v1")}
        onSelectDate={loadConnectionsArchiveDate}
      />

      <ArchiveModal
        isOpen={showSixDegreesArchive}
        onClose={() => setShowSixDegreesArchive(false)}
        currentDate={sixDegreesArchiveDate}
        fetchFn={fetchSixDegreesArchive}
        storagePrefix="casted-sixdegrees-v1"
        todayIncomplete={!getTodayLocalStatus("casted-sixdegrees-v1")}
        onSelectDate={loadSixDegreesArchiveDate}
      />

      <footer className="legal-footer">
        <a className="legal-link" href="/terms">Terms of Service</a>
        <span className="legal-separator">•</span>
        <a className="legal-link" href="/privacy">Privacy Policy</a>
        <span className="legal-separator">•</span>
        <a className="legal-link" href="/about">About</a>
        <span className="legal-separator">•</span>
        <a className="legal-link" href="/devlog">Devlog</a>
      </footer>

      <Analytics/>
      <SpeedInsights />
    </div>
  );
}


export default App;
