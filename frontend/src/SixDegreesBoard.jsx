import { useEffect, useMemo, useRef, useState } from "react";
import {
  searchSixDegreesFilms,
  listSixDegreesFilms,
  fetchSixDegreesFilmCast,
  fetchSixDegreesHint,
  applySixDegreesResult,
  fetchSixDegreesAttempts,
  recordSixDegreesArchiveGame,
  fetchSixDegreesStats,
  trackEvent,
} from "./api";
import PreviewControlsOverlay from "./PreviewControlsOverlay";

function actorToNode(actor) {
  return { type: "actor", tmdbId: actor.tmdbActorId, name: actor.name, profileUrl: actor.profileUrl };
}


// Treasure-map trail layout: start and end are pinned to opposite corners.
// Waypoints in between sweep left-right across the FULL board width in
// rows (a serpentine/boustrophedon path), advancing one row every
// WAYPOINTS_PER_ROW nodes — row count is derived from however many
// waypoints actually exist right now, not a fixed budget, so a long game
// (lots of real hops) always redistributes evenly across the whole board
// instead of asymptotically bunching up right in front of the end card.
// Positions are percent coordinates within the `.sixdeg-map` container,
// shared by both the SVG trail overlay (viewBox 0 0 100 100) and the
// absolutely-positioned node pins.
//
// Where start/end land is randomized per player (see mapLayout below) --
// everyone solves the same puzzle, but no two players' maps look
// identical. Free-form within a safe margin rather than fixed corners --
// `.sixdeg-map` is its own bounded box below the header/toggle and above
// the search/hint controls (separate flex siblings, not overlapping
// regions), so anywhere inside that margin is automatically clear of
// both regardless of viewport size.
const LAYOUT_MARGIN = 15;

// Mobile has too little width to risk a shallow-angle placement (e.g. two
// cards almost side by side near the same edge), so it's constrained to
// genuinely diagonal quadrants (top-left/bottom-right or top-right/
// bottom-left) — desktop has the room to be freer, but its minimum
// separation is calibrated to never fall below what that diagonal
// constraint guarantees on mobile (see the empirical floors noted below).
const MOBILE_BREAKPOINT = 640; // matches the .title-full/.title-short breakpoint elsewhere in App.css
const QUADRANT_BIAS = 0.55; // mobile: stay in the outer 55% of each quadrant's own half-span, away from center

function maxRadiusForAngle(angle, halfRange) {
  return halfRange / Math.max(Math.abs(Math.cos(angle)), Math.abs(Math.sin(angle)));
}

// Diagonal-quadrant layout (mobile): guarantees ~44+ unit separation by
// construction (worst case is both points sitting at the innermost edge
// of their quadrant, still comfortably apart) — always one of the two
// true diagonals, direction randomized so start isn't always "the
// top-left one."
function pickDiagonalQuadrantLayout() {
  const half = (100 - 2 * LAYOUT_MARGIN) / 2;
  const lo = () => LAYOUT_MARGIN + Math.random() * half * QUADRANT_BIAS;
  const hi = () => (100 - LAYOUT_MARGIN) - Math.random() * half * QUADRANT_BIAS;

  const useTlBrAxis = Math.random() < 0.5;
  const cornerA = useTlBrAxis ? { x: lo(), y: lo() } : { x: hi(), y: lo() }; // top-left or top-right
  const cornerB = useTlBrAxis ? { x: hi(), y: hi() } : { x: lo(), y: hi() }; // bottom-right or bottom-left

  return Math.random() < 0.5 ? { start: cornerA, end: cornerB } : { start: cornerB, end: cornerA };
}

// Free-form radial layout (desktop): start/end land roughly opposite each
// other around the map's center (a random angle apart, ±~23° of jitter so
// it's not a perfect mirror every time) at 75-100% of however far that
// angle can go before hitting the margin — measured over 20k runs this
// has a ~53-unit worst-case separation, comfortably above the mobile
// diagonal's own ~44-unit floor, so desktop is never "closer together"
// than mobile's guarantee even though it isn't locked to exact quadrants.
function pickDesktopRadialLayout() {
  const halfRange = (100 - 2 * LAYOUT_MARGIN) / 2;
  const cx = 50;
  const cy = 50;
  const angle = Math.random() * Math.PI * 2;
  const jitterAngle = (Math.random() - 0.5) * 0.4;
  const endAngle = angle + Math.PI + jitterAngle;

  const startR = maxRadiusForAngle(angle, halfRange) * (0.75 + Math.random() * 0.25);
  const endR = maxRadiusForAngle(endAngle, halfRange) * (0.75 + Math.random() * 0.25);

  return {
    start: { x: cx + Math.cos(angle) * startR, y: cy + Math.sin(angle) * startR },
    end: { x: cx + Math.cos(endAngle) * endR, y: cy + Math.sin(endAngle) * endR },
  };
}

function pickRandomLayout() {
  const isMobile = typeof window !== "undefined" && window.innerWidth <= MOBILE_BREAKPOINT;
  return isMobile ? pickDiagonalQuadrantLayout() : pickDesktopRadialLayout();
}

const WAYPOINTS_PER_ROW = 3;
const BAND_MIN = 8;
const BAND_MAX = 92;

function trailStepPos(stepIndex, startPos, endPos, totalWaypoints) {
  const row = Math.floor(stepIndex / WAYPOINTS_PER_ROW);
  const col = stepIndex % WAYPOINTS_PER_ROW;
  const totalRows = Math.max(1, Math.ceil(totalWaypoints / WAYPOINTS_PER_ROW));

  // First row sweeps away from whichever side the start card is already
  // on, so the trail reads as a continuation of it; each row after that
  // alternates direction (the "serpentine" part).
  const firstRowSweepsRight = startPos.x <= 50;
  const sweepsRight = row % 2 === 0 ? firstRowSweepsRight : !firstRowSweepsRight;
  const colT = WAYPOINTS_PER_ROW <= 1 ? 0.5 : col / (WAYPOINTS_PER_ROW - 1);
  const xT = sweepsRight ? colT : 1 - colT;
  const baseX = BAND_MIN + xT * (BAND_MAX - BAND_MIN);

  // +1/+1 (not the row's own index/count) keeps every row strictly
  // between the start and end rows, so even the very first or very last
  // waypoint row never lands on top of either landmark card.
  const rowT = (row + 1) / (totalRows + 1);
  const baseY = startPos.y + (endPos.y - startPos.y) * rowT;

  const zigzag = stepIndex % 2 === 0 ? -3 : 3;
  return { x: baseX, y: Math.max(8, Math.min(92, baseY + zigzag)) };
}

// Collision avoidance: every node (landmark or waypoint) has an
// approximate on-screen "radius" in the same percent-space the layout
// math already uses. Labels never truncate (full names always show), so
// a flat radius per node type isn't enough — "Bridget Jones: Mad About
// the Boy" renders far wider than "Cherry" but a fixed constant would
// treat them identically, letting long names visually collide even
// though the collision system "thinks" there's clearance. Radius scales
// with the actual name length instead, calibrated against a ~390px-wide
// mobile reference (device widths vary, so this is an estimate, not a
// pixel-perfect measurement — but it tracks real footprint far better
// than a constant that ignores name length entirely).
const WAYPOINT_RADIUS = 14;
const LANDMARK_RADIUS = 23;
const NODE_BUFFER = 5;
const REFERENCE_WIDTH_PX = 390;

function estimateNodeRadius(name, baseRadius, charWidthPx, paddingPx) {
  const labelWidthPx = (name?.length || 6) * charWidthPx + paddingPx;
  const labelHalfPercent = (labelWidthPx / 2 / REFERENCE_WIDTH_PX) * 100;
  return Math.max(baseRadius, labelHalfPercent + NODE_BUFFER);
}

// Font sizes: ~0.58rem (actor) / ~0.52rem (film) bold-ish labels -> ~5px
// and ~4.5px average character advance respectively, plus the label's own
// horizontal padding (6px each side = 12px, ~14px with border/rounding).
function waypointRadiusFor(node) {
  return estimateNodeRadius(node.name, WAYPOINT_RADIUS, node.type === "film" ? 4.6 : 5.2, 14);
}

function landmarkRadiusFor(name) {
  return estimateNodeRadius(name, LANDMARK_RADIUS, 5.6, 14);
}

function tooClose(pos, radius, placed) {
  return placed.some((p) => Math.hypot(p.pos.x - pos.x, p.pos.y - pos.y) < radius + p.radius + NODE_BUFFER);
}

// Exhaustive (but cheap — a few hundred points) grid search for a clear
// spot, rather than nudging the candidate directly away from whichever
// node it's closest to. An earlier version did the latter and had a real
// failure mode: pushing "away" from a conflict near the map's edge just
// runs into the boundary clamp, which silently caps the escape distance
// without the loop ever noticing it made no real progress — it can
// converge on a fixed point that's still overlapping. A grid search has
// no direction to get stuck in: among every point that fully clears every
// already-placed node, it picks whichever is closest to the original
// candidate (keeping the serpentine layout's shape as intact as
// possible); if the board is so crowded that nothing fully clears (an
// extreme case), it falls back to whichever point has the best
// worst-case clearance. Deterministic — no Math.random() — so the same
// path always resolves to the same layout.
const GRID_STEPS = 16;

function resolveCollision(candidate, radius, placed) {
  if (!tooClose(candidate, radius, placed)) return candidate;

  let bestClear = null;
  let bestOverall = null;
  for (let gx = 0; gx <= GRID_STEPS; gx++) {
    for (let gy = 0; gy <= GRID_STEPS; gy++) {
      const x = 6 + (gx / GRID_STEPS) * 88;
      const y = 6 + (gy / GRID_STEPS) * 88;
      let minClearance = Infinity;
      for (const p of placed) {
        const d = Math.hypot(p.pos.x - x, p.pos.y - y) - (radius + p.radius + NODE_BUFFER);
        if (d < minClearance) minClearance = d;
      }
      if (!bestOverall || minClearance > bestOverall.minClearance) {
        bestOverall = { x, y, minClearance };
      }
      if (minClearance >= 0) {
        const distFromCandidate = Math.hypot(x - candidate.x, y - candidate.y);
        if (!bestClear || distFromCandidate < bestClear.distFromCandidate) {
          bestClear = { x, y, distFromCandidate };
        }
      }
    }
  }
  const winner = bestClear || bestOverall;
  return { x: winner.x, y: winner.y };
}

// Computes every node's final position in one pass, index-aligned with
// `path` — start and end are reserved FIRST (even before the end is
// actually reached) so waypoints never get placed where the goal card
// sits, then each waypoint's serpentine candidate is nudged clear of
// every node already placed (both landmarks and earlier waypoints).
function computeAllNodePositions(path, status, startPos, endPos, totalWaypoints, endActorName) {
  const positions = new Array(path.length);
  const placed = [];

  positions[0] = startPos;
  placed.push({ pos: startPos, radius: landmarkRadiusFor(path[0]?.name) });
  placed.push({ pos: endPos, radius: landmarkRadiusFor(endActorName) });

  const isWon = status === "won";
  const lastIndex = path.length - 1;
  if (isWon) positions[lastIndex] = endPos;

  const middleEnd = isWon ? lastIndex : path.length;
  for (let i = 1; i < middleEnd; i++) {
    const candidate = trailStepPos(i - 1, startPos, endPos, totalWaypoints);
    const radius = waypointRadiusFor(path[i]);
    const resolved = resolveCollision(candidate, radius, placed);
    positions[i] = resolved;
    placed.push({ pos: resolved, radius });
  }
  return positions;
}

// ---- Deterministic "hand-drawn" trail between two nodes ----
// A tiny seeded PRNG (mulberry32) so the same puzzle + same segment index
// always draws the same wandering shape (loop/zigzag/swirl) — not a fresh
// random shape on every re-render or reload.
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashSeed(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) | 0;
  return h >>> 0;
}

// Builds a wandering polyline from `a` to `b` via a Catmull-Rom spline
// through a few randomly-jittered interior control points — some jitter is
// intentional, so the trail wobbles rather than being a dead-straight line,
// but it's now kept modest relative to segment length rather than "large
// on purpose": at the old 0.7x-of-distance perpendicular jitter, real
// puzzle layouts (segments spanning 45-80 units on the 0-100 board) were
// producing curves that genuinely looped away from a recognizable A-to-B
// path — confirmed visually (screenshot showed dashes that didn't read as
// connecting adjacent nodes) and reproduced live. Also clamps every point
// to a 2-98 safe margin: the old unclamped math could push a control point
// outside the SVG's 0-100 viewBox, which gets silently clipped by the
// SVG's default overflow:hidden — a real (if intermittent, seed-dependent)
// cause of dashes appearing "cut off" mid-trail.
function buildWigglyPoints(a, b, seed, sampleCount = 54) {
  const rnd = mulberry32(seed);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dist = Math.hypot(dx, dy) || 1;
  const ux = dx / dist;
  const uy = dy / dist;
  const px = -uy;
  const py = ux;
  const clamp = (v) => Math.max(2, Math.min(98, v));

  const NUM_CONTROL = 3;
  const controls = [{ x: a.x, y: a.y }];
  for (let i = 1; i <= NUM_CONTROL; i++) {
    const t = i / (NUM_CONTROL + 1);
    const along = t * dist + (rnd() - 0.5) * dist * 0.15;
    const perp = (rnd() - 0.5) * dist * 0.35;
    controls.push({ x: clamp(a.x + ux * along + px * perp), y: clamp(a.y + uy * along + py * perp) });
  }
  controls.push({ x: b.x, y: b.y });

  const pts = [];
  const n = controls.length;
  for (let i = 0; i < n - 1; i++) {
    const p0 = controls[Math.max(0, i - 1)];
    const p1 = controls[i];
    const p2 = controls[i + 1];
    const p3 = controls[Math.min(n - 1, i + 2)];
    const c1 = { x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6 };
    const c2 = { x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6 };
    const stepsThisSeg = Math.max(3, Math.round(sampleCount / (n - 1)));
    for (let s = 0; s < stepsThisSeg; s++) {
      const t = s / stepsThisSeg;
      const mt = 1 - t;
      const x = mt * mt * mt * p1.x + 3 * mt * mt * t * c1.x + 3 * mt * t * t * c2.x + t * t * t * p2.x;
      const y = mt * mt * mt * p1.y + 3 * mt * mt * t * c1.y + 3 * mt * t * t * c2.y + t * t * t * p2.y;
      pts.push({ x: clamp(x), y: clamp(y) });
    }
  }
  pts.push({ x: b.x, y: b.y });
  return pts;
}

// Turns a wiggly point list into a fixed number of short "hyphen" marks
// (not one continuous dashed stroke) so they can be revealed one at a
// time, each its own element with its own reveal delay. dashLen at 0.7x
// stride (up from 0.5x) keeps more of the curve's own length visible --
// shorter gaps between hyphens, which reads as a more continuous trail
// now that the underlying curve wanders less (see buildWigglyPoints).
const HYPHENS_PER_SEGMENT = 11;

function buildHyphens(points) {
  const stride = Math.max(1, Math.floor(points.length / HYPHENS_PER_SEGMENT));
  const dashLen = Math.max(1, Math.floor(stride * 0.7));
  const hyphens = [];
  for (let i = 0; i * stride < points.length - 1; i++) {
    const startIdx = i * stride;
    if (startIdx >= points.length - 1) break;
    const endIdx = Math.min(points.length - 1, startIdx + dashLen);
    hyphens.push({ a: points[startIdx], b: points[endIdx] });
  }
  return hyphens;
}

export default function SixDegreesBoard({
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
  const [showPreviewControls, setShowPreviewControls] = useState(true);
  const gameNumber = puzzle?.gameNumber;
  // Must match GameBoard's `{prefix}-{gameNumber}-{date}` shape — see
  // localResults.js, which parses hub-card state off this exact convention.
  const STORAGE_KEY = `casted-sixdegrees-v1-${gameNumber}-${puzzle?.date}`;

  const startNode = useMemo(() => (puzzle ? actorToNode(puzzle.startActor) : null), [puzzle]);
  const endNode = useMemo(() => (puzzle ? actorToNode(puzzle.endActor) : null), [puzzle]);

  const [savedState] = useState(() => {
    if (isArchiveMode || isPreviewMode) return null;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  });

  // A different device already finished today's puzzle for this anon_id —
  // show that persisted result instead of letting them replay. Carries the
  // full grading breakdown (see migration 1788888897000), so the result
  // screen renders the exact same scorecard as at completion time, not a
  // bare summary — a row written before that column existed just has
  // grading=null, which the render below already treats as "no scorecard."
  const existingResult = !isArchiveMode && !savedState ? puzzle?.existingResult : null;

  // Where start/end land — randomized once per player per puzzle, then
  // persisted (see the save effect below) so it stays put across reloads
  // instead of re-rolling every render.
  const [mapLayout] = useState(() => savedState?.mapLayout || pickRandomLayout());
  const { start: mapStartPos, end: mapEndPos } = mapLayout;

  const [path, setPath] = useState(() => {
    if (existingResult?.path) return existingResult.path;
    return savedState?.path || (startNode ? [startNode] : []);
  });
  const [invalidAttempts, setInvalidAttempts] = useState(existingResult?.invalidAttempts ?? savedState?.invalidAttempts ?? 0);
  const [hintsUsed, setHintsUsed] = useState(existingResult?.hintsUsed ?? savedState?.hintsUsed ?? 0);
  const [status, setStatus] = useState(() => (existingResult ? "won" : savedState?.status || "playing"));

  // Drives the "light travels from start to end" reveal on the trail and
  // its waypoints. Starts at 1 (just the start actor) unconditionally, not
  // path.length -- so a puzzle loaded already mid-game or already won
  // (resumed from cache, or a fresh completion) still gets the FULL
  // existing path staggered in on mount, not dumped in all at once. Reading
  // the ref during render (before the effect below updates it) is what
  // makes this work: it reflects steps that existed as of the LAST render,
  // so a single new hop added during live play only ever sees itself as
  // "new" (near-zero delay) -- it's never staggered behind the whole
  // path's depth, only whatever else showed up in this same render batch.
  const priorStepsRef = useRef(1);
  useEffect(() => {
    priorStepsRef.current = path.length;
  }, [path]);
  const priorSteps = Math.max(0, priorStepsRef.current - 1);
  const STEP_STAGGER_MS = 380;
  const NODE_AFTER_SEGMENT_MS = 220;
  function stepRevealDelayMs(stepIndex) {
    // Past attempts render fully solved and instantly -- no staggered
    // reveal, since that animation is meant to depict live progress, not
    // something that already happened.
    if (isViewingHistoricalAttempt) return 0;
    if (stepIndex <= priorSteps) return 0; // already existed -- won't remount/replay anyway
    return (stepIndex - priorSteps - 1) * STEP_STAGGER_MS;
  }
  // Hydrated from either persistence path: existingResult (server, for a
  // different device/session that already finished today) or savedState
  // (this same device's own localStorage, so a reload right after winning
  // doesn't lose the scorecard either) — both now carry the full breakdown
  // (see migration 1788888897000), not just the bare scalars they used to.
  const [grading, setGrading] = useState(() => existingResult?.grading || savedState?.grading || null);
  const [gradingPending, setGradingPending] = useState(false);
  // Sticky record of "I solved today's puzzle at least once" -- unlike
  // `path`/`grading` (which get wiped by resetPath() so the live board can
  // show a genuinely fresh attempt after Start Over), this never resets
  // once set, purely so the Hub card can keep showing "Solved" instead of
  // falling back to "not played today" the moment someone restarts to
  // chase a better score. See localResults.js / GameHub.jsx.
  const [lastCompletedSummary, setLastCompletedSummary] = useState(() => {
    if (savedState?.lastCompletedSummary) return savedState.lastCompletedSummary;
    if (existingResult) return { degreesUsed: existingResult.degreesUsed, combinedScore: existingResult.grading?.combinedScore ?? null };
    return null;
  });
  const [statsRecorded, setStatsRecorded] = useState(status !== "playing");
  // Every completed attempt at today's puzzle (Path history) -- populated
  // once on mount if this player already finished before, and refreshed
  // after every new completion (including a restart). null = viewing the
  // live/current attempt in the sidebar; a real number pins it to a past
  // one instead.
  const [attempts, setAttempts] = useState([]);
  const [viewingAttemptNumber, setViewingAttemptNumber] = useState(null);
  // What the map (and the Path list) actually render — the live in-progress
  // path by default, or a completed past attempt's path while a history tab
  // is selected. Past attempts are always fully solved, so they always
  // render with the "won" landmark/endpoint treatment regardless of the
  // live game's own current status.
  const isViewingHistoricalAttempt = viewingAttemptNumber != null;
  const viewedAttempt = isViewingHistoricalAttempt
    ? attempts.find((a) => a.attemptNumber === viewingAttemptNumber)
    : null;
  const displayedPath = isViewingHistoricalAttempt ? viewedAttempt?.path || path : path;
  const displayedStatus = isViewingHistoricalAttempt ? "won" : status;
  // How many waypoints (film + actor nodes between start and end) actually
  // exist right now — trailStepPos redistributes across this real count
  // rather than a fixed budget, so a long game spreads across the whole
  // board instead of clumping near the end.
  const totalWaypoints = Math.max(0, displayedStatus === "won" ? displayedPath.length - 2 : displayedPath.length - 1);
  // Every node's final on-map position, collision-resolved against every
  // other node — computed once per render rather than per-node, since
  // each new waypoint needs to know about every node already placed.
  const nodePositions = useMemo(
    () => computeAllNodePositions(displayedPath, displayedStatus, mapStartPos, mapEndPos, totalWaypoints, endNode?.name),
    [displayedPath, displayedStatus, mapStartPos, mapEndPos, totalWaypoints, endNode]
  );
  // The map grows taller as more waypoints pile up — collision radii are
  // in percent-of-container units, so a taller box turns the same percent
  // gap into more actual pixels of separation instead of everything
  // fighting for room in a fixed-size box.
  const totalRows = Math.max(1, Math.ceil(totalWaypoints / WAYPOINTS_PER_ROW));
  const mapMinHeightVh = Math.min(92, 46 + Math.max(0, totalRows - 3) * 9);
  const [stats, setStats] = useState(null);
  const [showStatsModal, setShowStatsModal] = useState(false);
  const [message, setMessage] = useState(null);

  const [filmQuery, setFilmQuery] = useState("");
  const [filmResults, setFilmResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [selectedFilm, setSelectedFilm] = useState(null); // { tmdbId, title, cast }
  const [loadingCast, setLoadingCast] = useState(false);
  const [hinting, setHinting] = useState(false);
  // Easy = browse the actor's full filmography / film's full cast, no
  // recall required. Hard = current design: type from memory to find the
  // connecting film. Purely a UI accessibility toggle — doesn't affect
  // grading (the same hop-by-hop validation runs either way). Defaults to
  // Easy so a first-time player lands somewhere they can actually make
  // progress without already knowing the mode exists.
  const [difficulty, setDifficulty] = useState("easy");

  const currentActor = path[path.length - 1] || null;
  const degreesUsed = path.filter((n) => n.type === "film").length;
  // Locked once the player has made any real move (a hop, or an invalid
  // film claim) — switching the recall/browse mode mid-puzzle would let
  // someone flip to Easy the moment they get stuck.
  const difficultyLocked = invalidAttempts > 0 || path.length > 1;

  // Same message as the movie/TV Hard Mode lock tooltip (App.jsx) — kept
  // identical on purpose so "you can't change this mid-game" reads as one
  // consistent rule across the app, not a different excuse per game mode.
  function showDifficultyLockedMessage() {
    setMessage("Must be set before the puzzle starts");
    setTimeout(() => setMessage(null), 2200);
  }

  function handleDifficultyClick(next) {
    if (difficultyLocked) {
      showDifficultyLockedMessage();
      return;
    }
    setDifficulty(next);
  }

  function handleDifficultyHover() {
    if (difficultyLocked) showDifficultyLockedMessage();
  }

  useEffect(() => {
    if (isPreviewMode) return;
    fetchSixDegreesStats().then(setStats).catch(() => setStats(null));
  }, [isPreviewMode]);

  useEffect(() => {
    // Mount-time only, for a player who already finished before this
    // component even rendered (existingResult / a completed savedState) --
    // a live win instead calls fetchSixDegreesAttempts directly inside
    // finishGame once its apply-result POST actually resolves, since
    // watching `status` here would fire the moment setStatus("won") runs,
    // which happens synchronously BEFORE that POST completes and races it.
    // No `status === "playing"` guard here on purpose -- a player who
    // restarted today's puzzle to chase a better score is back to
    // status "playing" for their NEW attempt, but still has real
    // completed attempts in their history that the Path tabs should show
    // immediately, not just after they finish this next attempt too.
    if (isArchiveMode || isPreviewMode || !gameNumber) return;
    fetchSixDegreesAttempts(gameNumber).then(setAttempts);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (isArchiveMode || isPreviewMode || existingResult) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ path, invalidAttempts, hintsUsed, status, mapLayout, grading, lastCompletedSummary }));
    } catch {}
  }, [STORAGE_KEY, isArchiveMode, isPreviewMode, existingResult, path, invalidAttempts, hintsUsed, status, mapLayout, grading, lastCompletedSummary]);

  // Debounced film search, scoped to the current actor's own filmography.
  // Easy mode shows the actor's full (browsable) filmography by default
  // instead of requiring 2+ typed characters first — typing still narrows
  // it down, same call either way once there's a real query.
  useEffect(() => {
    if (!currentActor || status !== "playing" || selectedFilm) return;
    const q = filmQuery.trim();
    if (q.length < 2) {
      if (difficulty === "easy") {
        setSearching(true);
        listSixDegreesFilms(currentActor.tmdbId)
          .then(setFilmResults)
          .finally(() => setSearching(false));
      } else {
        setFilmResults([]);
      }
      return;
    }
    setSearching(true);
    const t = setTimeout(() => {
      searchSixDegreesFilms(currentActor.tmdbId, q)
        .then(setFilmResults)
        .finally(() => setSearching(false));
    }, 300);
    return () => clearTimeout(t);
  }, [filmQuery, currentActor, status, selectedFilm, difficulty]);

  async function finishGame(finalPath) {
    if (statsRecorded) return;
    setStatsRecorded(true);
    if (!isPreviewMode) onGameFinished?.("won");
    if (isArchiveMode) {
      recordSixDegreesArchiveGame({
        gameNumber,
        puzzleDate: puzzle?.date,
        degreesUsed: finalPath.filter((n) => n.type === "film").length,
        hintsUsed,
        invalidAttempts,
        efficiencyScore: null,
      });
      return;
    }
    if (isPreviewMode) return;
    trackEvent("solved", { gameNumber, meta: { gameType: "sixdegrees", invalidAttempts, hintsUsed } });
    setGradingPending(true);
    try {
      const result = await applySixDegreesResult({ gameNumber, path: finalPath, invalidAttempts, hintsUsed });
      if (result?.grading) setGrading(result.grading);
      setLastCompletedSummary({
        degreesUsed: finalPath.filter((n) => n.type === "film").length,
        combinedScore: result?.grading?.combinedScore ?? null,
      });
      // Re-fetched from GET /stats (not just result.stats) because that
      // response is the raw six_degrees_player_stats upsert -- it doesn't
      // carry avg_efficiency_score/avg_obscurity_score, which only ever
      // get computed by the GET route's own aggregation query. Using
      // result.stats directly would blank those back out right after a win.
      fetchSixDegreesStats().then(setStats).catch(() => {});
      // Refreshed AFTER the POST resolves (not via a status-watching
      // effect) so this attempt's own just-written row is actually there
      // to fetch — see the mount-effect's comment for why.
      fetchSixDegreesAttempts(gameNumber).then(setAttempts);
    } finally {
      setGradingPending(false);
    }
  }

  function commitHop(filmNode, nextActorNode) {
    const nextPath = [...path, filmNode, nextActorNode];
    setPath(nextPath);
    setSelectedFilm(null);
    setFilmQuery("");
    setFilmResults([]);
    if (nextActorNode.tmdbId === endNode.tmdbId) {
      setStatus("won");
      finishGame(nextPath);
    }
  }

  const canStartOver = status === "won" && !isArchiveMode && grading != null;

  // Mid-game restart for someone who's gotten stuck -- only offered once
  // they've actually made a move (path.length > 1), since resetting a
  // puzzle they haven't touched yet does nothing.
  const canStartOverMidGame = status === "playing" && !isArchiveMode && path.length > 1;

  function resetPath() {
    setPath([startNode]);
    setInvalidAttempts(0);
    setHintsUsed(0);
    setStatus("playing");
    setGrading(null);
    setGradingPending(false);
    setStatsRecorded(false);
    setSelectedFilm(null);
    setFilmQuery("");
    setFilmResults([]);
    setMessage(null);
    setViewingAttemptNumber(null);
  }

  function handleStartOver() {
    if (!canStartOver || !startNode) return;
    if (!isPreviewMode) trackEvent("start_over", { gameNumber, meta: { gameType: "sixdegrees", stage: "post_game" } });
    resetPath();
  }

  function handleStartOverMidGame() {
    if (!canStartOverMidGame || !startNode) return;
    if (!window.confirm("Start over? This clears your current path back to the start.")) return;
    if (!isPreviewMode) trackEvent("start_over", { gameNumber, meta: { gameType: "sixdegrees", stage: "mid_game" } });
    resetPath();
  }

  // Jumps straight to the win screen using the puzzle's own precomputed
  // canonical_path -- only ever present on the admin preview response (see
  // GET /api/admin/six-degrees/puzzle), never the public route, so this is
  // a no-op outside preview mode. Intermediate nodes won't have photos
  // (canonical_path doesn't carry profileUrl/posterUrl), which is fine for
  // a dev tool whose job is confirming the win/scoring flow, not the map art.
  function previewForceWin() {
    if (status !== "playing" || !puzzle?.canonicalPath) return;
    setPath(puzzle.canonicalPath);
    setStatus("won");
    finishGame(puzzle.canonicalPath);
  }

  function previewSimulateInvalid() {
    if (status !== "playing") return;
    setInvalidAttempts((n) => n + 1);
  }

  async function handlePickFilm(film) {
    setLoadingCast(true);
    setMessage(null);
    try {
      const { filmTitle, filmPosterUrl, cast } = await fetchSixDegreesFilmCast(currentActor.tmdbId, film.tmdbId, gameNumber);
      setSelectedFilm({ tmdbId: film.tmdbId, title: filmTitle, posterUrl: filmPosterUrl, cast });
      setFilmResults([]);
    } catch (err) {
      setInvalidAttempts((n) => n + 1);
      setMessage(err.message || "That film doesn't connect here — try another.");
      setTimeout(() => setMessage(null), 2200);
    } finally {
      setLoadingCast(false);
    }
  }

  function handlePickCostar(costar) {
    if (!selectedFilm) return;
    commitHop(
      { type: "film", tmdbId: selectedFilm.tmdbId, name: selectedFilm.title, posterUrl: selectedFilm.posterUrl },
      { type: "actor", tmdbId: costar.tmdbActorId, name: costar.name, profileUrl: costar.profileUrl }
    );
  }

  async function handleHint() {
    if (hinting || status !== "playing") return;
    setHinting(true);
    setMessage(null);
    try {
      const hint = await fetchSixDegreesHint({ gameNumber, currentActorId: currentActor.tmdbId });
      setHintsUsed((n) => n + 1);
      commitHop(
        { type: "film", tmdbId: hint.film.tmdbId, name: hint.film.name, posterUrl: hint.film.posterUrl },
        { type: "actor", tmdbId: hint.actor.tmdbId, name: hint.actor.name, profileUrl: hint.actor.profileUrl }
      );
    } catch (err) {
      setMessage(err.message || "No hint available right now.");
      setTimeout(() => setMessage(null), 2200);
    } finally {
      setHinting(false);
    }
  }

  async function handleShare() {
    const heroFilm = path.find((n) => n.type === "film")?.name || "a shared film";
    const rarityPercent = grading?.rarity?.percentReliable ? grading.rarity.percent : null;
    const text = `CastMe Six Degrees #${gameNumber} 🎬\nConnected ${startNode.name} → ${endNode.name} in ${degreesUsed} link${degreesUsed === 1 ? "" : "s"} through ${heroFilm}${rarityPercent ? ` — a path only ${rarityPercent}% of players found.` : "."}\nhttps://castme.wtf`;
    try {
      if (navigator.share) {
        await navigator.share({ text });
        if (!isPreviewMode && !isArchiveMode) trackEvent("share_native", { gameNumber, meta: { gameType: "sixdegrees" } });
        return;
      }
      await navigator.clipboard.writeText(text);
      setMessage("Copied to clipboard!");
      setTimeout(() => setMessage(null), 1500);
      if (!isPreviewMode && !isArchiveMode) trackEvent("share_clipboard", { gameNumber, meta: { gameType: "sixdegrees" } });
    } catch {}
  }

  if (!puzzle || !startNode || !endNode) return null;

  return (
    <div className="six-degrees-board">
      {isPreviewMode && showPreviewControls && (
        <PreviewControlsOverlay
          hidePreviewBadge={hidePreviewBadge}
          setHidePreviewBadge={setHidePreviewBadge}
          hideHeaderChrome={hideHeaderChrome}
          setHideHeaderChrome={setHideHeaderChrome}
          onRevealNext={handleHint}
          onReset={resetPath}
          onWrong={previewSimulateInvalid}
          onForceWin={previewForceWin}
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

      {status === "playing" && (
        <div className="sixdeg-difficulty-toggle" role="group" aria-label="Difficulty">
          <button
            type="button"
            className={`sixdeg-difficulty-btn${difficulty === "easy" ? " sixdeg-difficulty-btn-active" : ""}${difficultyLocked ? " sixdeg-difficulty-btn-locked" : ""}`}
            onClick={() => handleDifficultyClick("easy")}
            onMouseEnter={handleDifficultyHover}
            title={difficultyLocked ? "Must be set before the puzzle starts" : undefined}
          >
            Easy
          </button>
          <button
            type="button"
            className={`sixdeg-difficulty-btn${difficulty === "hard" ? " sixdeg-difficulty-btn-active" : ""}${difficultyLocked ? " sixdeg-difficulty-btn-locked" : ""}`}
            onClick={() => handleDifficultyClick("hard")}
            onMouseEnter={handleDifficultyHover}
            title={difficultyLocked ? "Must be set before the puzzle starts" : undefined}
          >
            Hard
          </button>
        </div>
      )}

      <div className="sixdeg-order-chart">
        <div className="sixdeg-order-chart-title">Path</div>
        {attempts.length > 0 && (
          <div className="sixdeg-attempt-tabs">
            <button
              type="button"
              className={`sixdeg-attempt-tab${viewingAttemptNumber == null ? " sixdeg-attempt-tab-active" : ""}`}
              onClick={() => setViewingAttemptNumber(null)}
            >
              Now
            </button>
            {attempts.map((a) => (
              <button
                key={a.attemptNumber}
                type="button"
                className={`sixdeg-attempt-tab${viewingAttemptNumber === a.attemptNumber ? " sixdeg-attempt-tab-active" : ""}`}
                onClick={() => setViewingAttemptNumber(a.attemptNumber)}
                title={`Attempt ${a.attemptNumber}: ${a.degreesUsed} links, efficiency ${a.efficiencyScore}${a.isBest ? " (best)" : ""}`}
              >
                {a.attemptNumber}{a.isBest ? "★" : ""}
              </button>
            ))}
          </div>
        )}
        <ol className="sixdeg-order-chart-list">
          {displayedPath.map((node, i) => (
            <li key={i} className={node.type === "actor" ? "sixdeg-order-actor" : "sixdeg-order-film"}>
              {node.name}
            </li>
          ))}
        </ol>
      </div>

      <div className="sixdeg-map" style={{ minHeight: `${mapMinHeightVh}vh` }}>
        <svg className="sixdeg-map-trail-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {(() => {
            // Precompute every segment's hyphens once so the total count is
            // known up front -- the idle glow (below) needs each hyphen's
            // GLOBAL position across the whole path, not just its position
            // within its own segment, to sweep continuously start-to-finish
            // rather than restarting mid-path once per segment.
            const allSegments = displayedPath.slice(0, -1).map((_, i) => {
              const a = nodePositions[i];
              const b = nodePositions[i + 1];
              const seed = hashSeed(`${gameNumber}:${i}`);
              return buildHyphens(buildWigglyPoints(a, b, seed));
            });
            const totalHyphenCount = allSegments.reduce((sum, hs) => sum + hs.length, 0);
            const GLOW_CYCLE_MS = 8000;
            let globalHyphenIndex = 0;

            return allSegments.map((hyphens, i) => {
              const HYPHEN_STAGGER_MS = 140;
              const baseDelay = stepRevealDelayMs(i + 1);
              return (
                <g key={i}>
                  {hyphens.map((h, hi) => {
                    const revealDelay = baseDelay + hi * HYPHEN_STAGGER_MS;
                    // Negative delay phases this hyphen's own infinite loop so
                    // all hyphens share one continuous, synced sweep instead of
                    // each restarting independently -- see sixdeg-hyphen-glow-loop.
                    // A negative animation-delay means "act as though this
                    // animation already started |delay| ago" -- i.e. a BIGGER
                    // negative delay reaches its bright keyframe SOONER, not
                    // later. So hyphens near the START of the path (small
                    // globalHyphenIndex) need the biggest head start, and
                    // hyphens near the END need almost none -- the opposite of
                    // what globalHyphenIndex itself counts up to.
                    const glowDelay = -(((totalHyphenCount - globalHyphenIndex) / totalHyphenCount) * GLOW_CYCLE_MS);
                    globalHyphenIndex++;
                    return (
                      <line
                        key={hi}
                        x1={h.a.x} y1={h.a.y} x2={h.b.x} y2={h.b.y}
                        className={"sixdeg-trail-hyphen" + (displayedStatus === "won" ? " sixdeg-trail-hyphen-idle-glow" : "")}
                        style={{
                          animationDelay: displayedStatus === "won" ? `${revealDelay}ms, ${glowDelay}ms` : `${revealDelay}ms`,
                        }}
                      />
                    );
                  })}
                </g>
              );
            });
          })()}
        </svg>

        <div className="sixdeg-map-node sixdeg-map-node-landmark" style={{ left: `${mapStartPos.x}%`, top: `${mapStartPos.y}%` }}>
          <div className="connections-tile-photo sixdeg-endpoint-photo">
            {startNode.profileUrl ? <img src={startNode.profileUrl} alt={startNode.name} /> : <span>{startNode.name?.[0] || "?"}</span>}
          </div>
          <span className="sixdeg-map-node-label">{startNode.name}</span>
        </div>

        {displayedPath.slice(1, displayedStatus === "won" ? -1 : undefined).map((node, i) => {
          const pos = nodePositions[i + 1];
          const isCurrent = displayedStatus === "playing" && i === displayedPath.length - 2;
          const rotate = (i % 3) - 1;
          const photoUrl = node.type === "actor" ? node.profileUrl : node.posterUrl;
          const nodeDelay = stepRevealDelayMs(i + 1) + NODE_AFTER_SEGMENT_MS;
          return (
            <div
              key={i}
              className={`sixdeg-map-node ${node.type === "actor" ? "sixdeg-map-node-actor" : "sixdeg-map-node-film"}${isCurrent ? " sixdeg-map-node-current" : ""}`}
              style={{ left: `${pos.x}%`, top: `${pos.y}%`, "--pin-rotate": `${rotate * 4}deg`, animationDelay: `${nodeDelay}ms` }}
            >
              {photoUrl && (
                <div className={`sixdeg-map-node-photo${node.type === "film" ? " sixdeg-map-node-photo-film" : ""}`}>
                  <img src={photoUrl} alt={node.name} />
                </div>
              )}
              <span className="sixdeg-map-node-label">{node.name}</span>
            </div>
          );
        })}

        <div
          className={`sixdeg-map-node sixdeg-map-node-landmark sixdeg-map-node-goal${displayedStatus === "won" ? " sixdeg-map-node-found" : ""}`}
          style={{ left: `${mapEndPos.x}%`, top: `${mapEndPos.y}%` }}
        >
          <div className="connections-tile-photo sixdeg-endpoint-photo">
            {endNode.profileUrl ? <img src={endNode.profileUrl} alt={endNode.name} /> : <span>{endNode.name?.[0] || "?"}</span>}
          </div>
          <span className="sixdeg-map-node-label">{endNode.name}</span>
        </div>
      </div>

      {status === "playing" && (
        <>
          <div className="sixdeg-current-label">
            Current actor: <strong>{currentActor.name}</strong>
          </div>

          {!selectedFilm && (
            <div className="sixdeg-search-area">
              <div className="sixdeg-input-wrap">
                <input
                  type="text"
                  className="sixdeg-film-input"
                  placeholder={`A film ${currentActor.name} was in…`}
                  value={filmQuery}
                  onChange={(e) => setFilmQuery(e.target.value)}
                  disabled={loadingCast}
                />
                {(searching || loadingCast) && <span className="sixdeg-input-spinner" aria-hidden="true" />}
              </div>
              {!loadingCast && filmResults.length > 0 && (
                <div className="sixdeg-result-list">
                  {filmResults.map((f) => (
                    <button key={f.tmdbId} type="button" className="sixdeg-result-item" onClick={() => handlePickFilm(f)}>
                      {f.title}{f.year ? ` (${f.year})` : ""}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {selectedFilm && (
            <div className="sixdeg-cast-picker">
              <div className="sixdeg-cast-picker-title">
                Who did {currentActor.name} work with in <strong>{selectedFilm.title}</strong>?
              </div>
              <div className="sixdeg-result-list">
                {selectedFilm.cast.map((c) => (
                  <button key={c.tmdbActorId} type="button" className="sixdeg-result-item sixdeg-result-item-actor" onClick={() => handlePickCostar(c)}>
                    <span className="sixdeg-costar-avatar">
                      {c.profileUrl ? <img src={c.profileUrl} alt="" /> : <span>{c.name?.[0] || "?"}</span>}
                    </span>
                    {c.name}
                  </button>
                ))}
              </div>
              <button type="button" className="premium-link" onClick={() => setSelectedFilm(null)}>
                ← Try a different film
              </button>
            </div>
          )}

          <div className={"connections-toast" + (message ? " connections-toast-visible" : "")}>
            {message || " "}
          </div>

          <div className="connections-action-row">
            <button type="button" className="connections-shuffle-btn" onClick={handleHint} disabled={hinting}>
              {hinting ? "Thinking…" : "Get a hint"}
            </button>
            {canStartOverMidGame && (
              <button type="button" className="connections-shuffle-btn" onClick={handleStartOverMidGame}>
                ↻ Start over
              </button>
            )}
          </div>

          {(invalidAttempts > 0 || hintsUsed > 0) && (
            <div className="sixdeg-attempt-counter">
              {invalidAttempts > 0 && <span>{invalidAttempts} invalid attempt{invalidAttempts === 1 ? "" : "s"}</span>}
              {hintsUsed > 0 && <span>{hintsUsed} hint{hintsUsed === 1 ? "" : "s"} used</span>}
            </div>
          )}
        </>
      )}

      {status !== "playing" && (
        <div className="connections-result">
          <div className="connections-result-message">
            Connected {startNode.name} → {endNode.name} in {degreesUsed} link{degreesUsed === 1 ? "" : "s"}!
          </div>

          {gradingPending && !grading && (
            <div className="status" style={{ textAlign: "center", fontSize: "0.82rem" }}>Calculating your score…</div>
          )}

          {grading && (
            <div className="stats-stack">
              <div className="stat-card">
                <div className="stat-card-left">
                  <span className="stat-label">Efficiency</span>
                  <span className="stat-subtext">
                    {grading.efficiency.degreesUsed} links (shortest: {grading.efficiency.shortestDegrees})
                  </span>
                </div>
                <span className="stat-value">{grading.efficiency.score}/100</span>
              </div>
              <div className="stat-card">
                <div className="stat-card-left">
                  <span className="stat-label">Obscurity</span>
                  <span className="stat-subtext">
                    {grading.obscurity.canonicalMeanPopularity != null ? "vs. the shortest path" : "no baseline for this puzzle"}
                  </span>
                </div>
                <span className="stat-value">{grading.obscurity.score}/100</span>
              </div>
              <div className="stat-card">
                <div className="stat-card-left">
                  <span className="stat-label">Score</span>
                  <span className="stat-subtext">
                    {grading.hintCarried
                      ? "hints found the whole path — try it without hints for a real score"
                      : grading.populationPercentile != null
                      ? `beats ${grading.populationPercentile}% of today's players`
                      : "efficiency + obscurity"}
                  </span>
                </div>
                <span className="stat-value">{grading.combinedScore}/100</span>
              </div>
            </div>
          )}

          <button type="button" className="connections-submit-btn" onClick={handleShare}>
            Share result
          </button>

          {canStartOver && (
            <button type="button" className="sixdeg-secondary-btn sixdeg-start-over-btn" onClick={handleStartOver}>
              ↻ Start over for a better score
            </button>
          )}
          {status === "won" && !isArchiveMode && grading != null && grading.efficiency.score >= 100 && (
            <div className="sixdeg-attempt-counter">Come back tomorrow for the next one!</div>
          )}

          <div className="sixdeg-nav-row">
            <button type="button" className="sixdeg-secondary-btn" onClick={() => setShowStatsModal(true)}>
              Stats
            </button>
            {!isArchiveMode && (
              <button type="button" className="sixdeg-secondary-btn" onClick={() => onOpenArchive?.()}>
                Archive
              </button>
            )}
            {!isArchiveMode && onSwitchMode && (
              <button type="button" className="sixdeg-secondary-btn" onClick={() => onSwitchMode()}>
                ← Back to hub
              </button>
            )}
          </div>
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
            <div style={{ fontWeight: 800, fontSize: "1.05rem", textAlign: "center" }}>Six Degrees stats</div>

            <div className="stats-stack">
              <div className="stat-card">
                <span className="stat-label">Played</span>
                <span className="stat-value">{stats.total_games}</span>
              </div>
              <div className="stat-card">
                <span className="stat-label">Current streak</span>
                <span className="stat-value">{stats.current_streak}</span>
              </div>
              <div className="stat-card">
                <span className="stat-label">Best streak</span>
                <span className="stat-value">{stats.best_streak}</span>
              </div>
              <div className="stat-card">
                <span className="stat-label">Best efficiency</span>
                <span className="stat-value">{stats.best_efficiency_score ?? "—"}</span>
              </div>
              <div className="stat-card">
                <span className="stat-label">Avg efficiency</span>
                <span className="stat-value">{stats.avg_efficiency_score ?? "—"}</span>
              </div>
              <div className="stat-card">
                <span className="stat-label">Avg obscurity</span>
                <span className="stat-value">{stats.avg_obscurity_score ?? "—"}</span>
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
