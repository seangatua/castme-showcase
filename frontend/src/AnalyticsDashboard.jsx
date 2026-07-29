import { useEffect, useMemo, useState, useRef } from "react";
import TVScheduler from "./TVScheduler";
import SixDegreesScheduler from "./SixDegreesScheduler";
import DifficultyPredictor from "./DifficultyPredictor";
import TrafficSources from "./TrafficSources";
import FeedbackModeration from "./FeedbackModeration";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
  Legend,
  ReferenceLine,
} from "recharts";

import { MapContainer, GeoJSON } from "react-leaflet";
import "leaflet/dist/leaflet.css";

// Public-domain country boundaries (Natural Earth 110m via a long-standing
// mirror repo), keyed by ISO_A2 to match geoip's country codes. Cached in
// localStorage since the file is ~800KB and borders never change.
const WORLD_GEOJSON_URL = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_110m_admin_0_countries.geojson";
const WORLD_GEOJSON_CACHE_KEY = "castme-world-geojson-v1";
const WORLD_GEOJSON_CACHE_MAX_AGE = 7 * 24 * 60 * 60 * 1000; // 7 days

// Sequential blue ramp, dark→light = low→high magnitude, so on this dark map
// background low-count countries recede toward the surface and high-count
// countries stand out (the inverse of the same ramp on a light surface).
const SEQ_BLUE = [
  "#0d366b", "#104281", "#184f95", "#1c5cab", "#256abf", "#2a78d6", "#3987e5",
  "#5598e7", "#6da7ec", "#86b6ef", "#9ec5f4", "#b7d3f6", "#cde2fb",
];
const NO_DATA_FILL = "rgba(255,255,255,0.05)";
const NO_DATA_BORDER = "rgba(255,255,255,0.12)";

// Single source of truth for every color used in this dashboard. Recharts
// SVG props need literal color values (not CSS vars), so this stays a plain
// JS object rather than living only in CSS. Categorical slots are the
// dataviz skill's dark-mode 8-slot palette, validated with
// `validate_palette.js` against this app's real card surface (#0d0f15) —
// see the plan doc for the validator output. Each entity (movie/tv/
// connections/total) gets ONE slot, used everywhere that entity appears —
// never re-picked per chart, per the skill's "color follows the entity"
// rule. Status colors are a separate, semantically distinct set reused for
// funnel states (loaded/solved/failed) and alert severity.
const PALETTE = {
  ink: { primary: "#e9eef9", secondary: "#8a93a7", muted: "#6b7280" },
  grid: "rgba(255,255,255,0.08)",
  movie: "#3987e5",       // slot 1 blue — 🎬
  tv: "#d95926",          // slot 8 orange — 📺
  connections: "#9085e9", // slot 5 violet — 🧩
  total: "#199e70",       // slot 2 aqua — the combined-total series
  status: {
    good: "#0ca30c",
    warning: "#fab219",
    serious: "#ec835a",
    critical: "#d03b3b",
    info: "#3987e5",
  },
};

function colorForCount(count, maxCount) {
  if (!count || count <= 0 || !maxCount) return null; // "no data" — caller falls back
  // Log scale so one dominant country (e.g. US) doesn't wash out the rest.
  const t = Math.log(count + 1) / Math.log(maxCount + 1);
  const idx = Math.min(SEQ_BLUE.length - 1, Math.round(t * (SEQ_BLUE.length - 1)));
  return SEQ_BLUE[idx];
}

function PlayerChoropleth({ countryCounts }) {
  const [geo, setGeo] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const cachedRaw = localStorage.getItem(WORLD_GEOJSON_CACHE_KEY);
        if (cachedRaw) {
          const cached = JSON.parse(cachedRaw);
          if (Date.now() - cached.at < WORLD_GEOJSON_CACHE_MAX_AGE) {
            if (!cancelled) setGeo(cached.data);
            return;
          }
        }
        const res = await fetch(WORLD_GEOJSON_URL);
        if (!res.ok) throw new Error(`Failed to load world map (${res.status})`);
        const data = await res.json();
        if (!cancelled) setGeo(data);
        try {
          localStorage.setItem(WORLD_GEOJSON_CACHE_KEY, JSON.stringify({ at: Date.now(), data }));
        } catch {} // localStorage quota — non-fatal, just skip the cache
      } catch (err) {
        if (!cancelled) setError(err.message || "Failed to load world map");
      }
    }
    load();
    return () => { cancelled = true; };
  }, []);

  const maxCount = useMemo(() => {
    let max = 0;
    for (const c of countryCounts.values()) max = Math.max(max, c);
    return max;
  }, [countryCounts]);

  const styleForIso = (iso) => {
    const count = countryCounts.get(iso) || 0;
    const fill = colorForCount(count, maxCount);
    return {
      fillColor: fill || NO_DATA_FILL,
      fillOpacity: fill ? 0.88 : 1,
      color: fill ? "rgba(0,0,0,0.4)" : NO_DATA_BORDER,
      weight: 0.75,
    };
  };

  const onEachFeature = (feature, layer) => {
    const iso = feature.properties?.ISO_A2;
    const name = feature.properties?.NAME || iso || "Unknown";
    const count = countryCounts.get(iso) || 0;

    const tooltipEl = document.createElement("div");
    const strong = document.createElement("strong");
    strong.textContent = count.toLocaleString();
    tooltipEl.appendChild(strong);
    tooltipEl.appendChild(document.createTextNode(` player${count === 1 ? "" : "s"} — `));
    tooltipEl.appendChild(document.createTextNode(name));
    layer.bindTooltip(tooltipEl, { sticky: true });

    layer.on({
      mouseover: (e) => {
        e.target.setStyle({ weight: 2, color: "#ffffff", fillOpacity: 1 });
        e.target.bringToFront();
      },
      mouseout: (e) => {
        e.target.setStyle(styleForIso(iso));
      },
    });
  };

  if (error) {
    return (
      <div style={{ height: 380, background: "#000", borderRadius: 8, display: "flex", alignItems: "center", justifyContent: "center", color: PALETTE.status.critical, fontSize: "0.85rem" }}>
        {error}
      </div>
    );
  }
  if (!geo) {
    return (
      <div style={{ height: 380, background: "#000", borderRadius: 8, display: "flex", alignItems: "center", justifyContent: "center", color: "#6b7280", fontSize: "0.85rem" }}>
        Loading world map…
      </div>
    );
  }

  return (
    <div style={{ height: 380, borderRadius: 8, overflow: "hidden", background: "#000" }}>
      <MapContainer
        center={[20, 0]}
        zoom={1.5}
        minZoom={1}
        style={{ height: "100%", width: "100%", background: "#000" }}
        scrollWheelZoom={false}
        attributionControl={false}
      >
        <GeoJSON
          key={maxCount}
          data={geo}
          style={(feature) => styleForIso(feature.properties?.ISO_A2)}
          onEachFeature={onEachFeature}
        />
      </MapContainer>
      <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 4px 0", fontSize: "0.68rem", color: "#6b7280" }}>
        <span>Fewer players</span>
        <div style={{ flex: 1, height: 6, borderRadius: 3, background: `linear-gradient(90deg, ${SEQ_BLUE.join(",")})` }} />
        <span>More players</span>
      </div>
    </div>
  );
}

const ADMIN_API_BASE = "https://casted.onrender.com";
const SETTINGS_KEY = "analytics_settings_v1";
const DISMISSED_KEY = "analytics_alerts_dismissed_v1";

// Defaults for thresholds
const DEFAULT_SETTINGS = {
  shareRateMin: 0.15,        // 15%
  churnMax: 0.40,            // 40%
  spikeSigma: 2.0,           // 2σ
  mispriceWinRateMax: 0.25,  // < 25% win rate
  mispriceLiquidityMax: 20,  // < 20 players
};

// Every "day" bucket on this dashboard (DAU, retention, monthly summaries,
// per-puzzle timestamps) is the *viewer's own browser-local* calendar day —
// deliberately, not UTC. The mental model: "today" on this dashboard means
// the same midnight-to-midnight window the admin's own clock is in, and
// events roll from one puzzle's numbers into the next at that same local
// midnight (see `todaysPuzzleNumbers` below, fetched with this exact
// browser timezone so the two stay in lockstep). Use `get*`/`set*` (local)
// everywhere a YMD string round-trips through a Date, never the UTC
// equivalents, so nothing here silently drifts onto a different reference
// frame than the one shown in the timezone banner near the top of the page.
function toLocalDateYMD(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const da = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${da}`;
}
function formatDateShort(ymd) {
  if (!ymd) return "—";
  const d = new Date(`${ymd}T00:00:00`);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

// Movie/TV crossover. All-time + a "fair" cut restricted to players who first
// appeared on/after TV launched (so movie's head start doesn't inflate movie-only).
// "Played" = finished a game (solved/failed).
function computeCrossover(events) {
  const FIN = (t) => t === "solved" || t === "failed";

  let tvLaunch = null;
  for (const ev of events || []) {
    if (!FIN(ev?.event_type)) continue;
    if (ev.meta?.gameType === "tv") {
      const ymd = toLocalDateYMD(ev.created_at);
      if (ymd && (!tvLaunch || ymd < tvLaunch)) tvLaunch = ymd;
    }
  }

  const firstDay = new Map();
  const types = new Map();
  for (const ev of events || []) {
    if (!ev?.anon_id || !ev?.created_at) continue;
    const ymd = toLocalDateYMD(ev.created_at);
    if (ymd && (!firstDay.has(ev.anon_id) || ymd < firstDay.get(ev.anon_id))) {
      firstDay.set(ev.anon_id, ymd);
    }
    if (!FIN(ev.event_type)) continue;
    if (!types.has(ev.anon_id)) types.set(ev.anon_id, { movie: false, tv: false });
    const t = types.get(ev.anon_id);
    if (ev.meta?.gameType === "tv") t.tv = true;
    else t.movie = true;
  }

  const tally = (filterFn) => {
    let both = 0, movieOnly = 0, tvOnly = 0;
    for (const [id, t] of types) {
      if (filterFn && !filterFn(id)) continue;
      if (t.movie && t.tv) both++;
      else if (t.movie) movieOnly++;
      else if (t.tv) tvOnly++;
    }
    return { both, movieOnly, tvOnly, total: both + movieOnly + tvOnly };
  };

  return {
    tvLaunch,
    allTime: tally(null),
    fair: tally((id) => tvLaunch && firstDay.get(id) >= tvLaunch),
  };
}
// Day-over-day return: of a day's players, how many came back the next day.
// Mirrors the SQL retention query, using the dashboard's local-day convention.
function computeDayOverDayRetention(events, limit = 14) {
  const dayUsers = new Map(); // ymd -> Set(anon_id)
  for (const ev of events || []) {
    if (!ev?.anon_id || !ev?.created_at) continue;
    const ymd = toLocalDateYMD(ev.created_at);
    if (!ymd) continue;
    if (!dayUsers.has(ymd)) dayUsers.set(ymd, new Set());
    dayUsers.get(ymd).add(ev.anon_id);
  }

  const nextYmd = (ymd) => {
    const d = new Date(`${ymd}T00:00:00`);
    d.setDate(d.getDate() + 1);
    return toLocalDateYMD(d.toISOString());
  };

  const rows = [];
  for (const [ymd, users] of dayUsers) {
    const nextUsers = dayUsers.get(nextYmd(ymd));
    let returned = 0;
    if (nextUsers) for (const id of users) if (nextUsers.has(id)) returned++;
    const played = users.size;
    rows.push({
      day: ymd,
      played,
      returned,
      pct: played > 0 ? (100 * returned) / played : 0,
    });
  }

  rows.sort((a, b) => (a.day < b.day ? 1 : -1)); // newest first
  return rows.slice(0, limit);
}
function unionSize(aSet, bSet) {
  return new Set([...aSet, ...bSet]).size;
}

// Fingerprint helper for alerts; include kind and main parameters
function alertFingerprint(a) {
  // Attach puzzle id for mispricing; include numerical values for comparisons
  const payload = a.payload ? JSON.stringify(a.payload) : "";
  return `${a.kind}:${payload}`;
}

/**
 * Base analytics
 */
function groupAnalytics(events) {
  const dauMap = new Map();
  const puzzleMap = new Map();
  const tvPuzzleMap = new Map();
  const connectionsPuzzleMap = new Map();
  const overallPlayers = new Set();
  const overallSharers = new Set();

  for (const ev of events || []) {
    const { anon_id, created_at, game_number, event_type, meta } = ev || {};
    if (!created_at) continue;
    const localYMD = toLocalDateYMD(created_at);
    if (!localYMD) continue;

    if (anon_id) overallPlayers.add(anon_id);

    if (!dauMap.has(localYMD)) dauMap.set(localYMD, new Set());
    if (anon_id && ["loaded", "guess", "solved", "failed"].includes(event_type)) {
      dauMap.get(localYMD).add(anon_id);
      // Per-mode DAU (movie/tv/connections)
      const gameType = meta?.gameType === "tv" ? "tv" : meta?.gameType === "connections" ? "connections" : "movie";
      const tvKey = localYMD + "__tv";
      const mvKey = localYMD + "__mv";
      const cxKey = localYMD + "__cx";
      if (!dauMap.has(tvKey)) dauMap.set(tvKey, new Set());
      if (!dauMap.has(mvKey)) dauMap.set(mvKey, new Set());
      if (!dauMap.has(cxKey)) dauMap.set(cxKey, new Set());
      if (gameType === "tv") dauMap.get(tvKey).add(anon_id);
      else if (gameType === "connections") dauMap.get(cxKey).add(anon_id);
      else dauMap.get(mvKey).add(anon_id);
    }

    if (game_number != null && anon_id) {
      // Connections has its own game_number sequence, independent of
      // movies/TV — without this 3-way split, a Connections puzzle #5
      // silently pollutes movie puzzle #5's stats (same game_number,
      // different puzzle entirely).
      const gameType = meta?.gameType === "tv" ? "tv" : meta?.gameType === "connections" ? "connections" : "movie";
      const targetMap = gameType === "tv" ? tvPuzzleMap : gameType === "connections" ? connectionsPuzzleMap : puzzleMap;

      if (!targetMap.has(game_number)) {
        targetMap.set(game_number, {
          gameNumber: game_number,
          playersLoaded: new Set(),
          playersGuessed: new Set(),
          playersSolved: new Set(),
          playersFailed: new Set(),
          shareUsers: new Set(),
          solvedAttemptsSum: 0,
          solvedCount: 0,
          timestamps: [],
        });
      }
      const ps = targetMap.get(game_number);
      ps.timestamps.push(created_at);

      if (event_type === "loaded") ps.playersLoaded.add(anon_id);
      else if (event_type === "guess") ps.playersGuessed.add(anon_id);
      else if (event_type === "solved") {
        ps.playersSolved.add(anon_id);
        ps.playersGuessed.add(anon_id);
        const attempts = meta?.attempts;
        if (typeof attempts === "number") {
          ps.solvedAttemptsSum += attempts;
          ps.solvedCount += 1;
        }
      } else if (event_type === "failed") {
        ps.playersFailed.add(anon_id);
        ps.playersGuessed.add(anon_id);
      } else if (event_type === "share") {
        ps.shareUsers.add(anon_id);
      }
    }

    if (event_type === "share" && anon_id) {
      overallSharers.add(anon_id);
    }
  }

  const dau = Array.from(dauMap.entries())
    .filter(([date]) => !date.includes("__"))
    .map(([date, set]) => ({
      date,
      dau: set.size,
      dauMovie: dauMap.get(date + "__mv")?.size || 0,
      dauTV: dauMap.get(date + "__tv")?.size || 0,
      dauConnections: dauMap.get(date + "__cx")?.size || 0,
    }))
  .sort((a, b) => (a.date < b.date ? -1 : 1));

  const puzzles = Array.from(puzzleMap.values())
    .map((ps) => {
      const players = unionSize(ps.playersLoaded, ps.playersGuessed);
      const solved = ps.playersSolved.size;
      const failed = ps.playersFailed.size;
      const shares = ps.shareUsers.size;
      const avgAttempts = ps.solvedCount > 0 ? ps.solvedAttemptsSum / ps.solvedCount : null;
      const winRate = players ? solved / players : null;
      const shareRate = solved ? shares / solved : null;

      const firstWindowEnd = ps.timestamps.length
        ? new Date(ps.timestamps[0]).getTime() + 24 * 3600 * 1000
        : null;
      let first24 = 0, next24 = 0;
      if (firstWindowEnd) {
        for (const ts of ps.timestamps) {
          const t = new Date(ts).getTime();
          if (t <= firstWindowEnd) first24++;
          else if (t <= firstWindowEnd + 24 * 3600 * 1000) next24++;
        }
      }
      const momentum = first24 > 0 ? (next24 - first24) / first24 : null;
      const expectedShares = solved * 0.3;
      const alpha = expectedShares > 0 ? (shares - expectedShares) / expectedShares : null;

      return {
        gameNumber: ps.gameNumber,
        playersLoaded: players,
        playersSolved: solved,
        playersFailed: failed,
        shares,
        avgAttempts,
        winRate,
        shareRate,
        momentum,
        alpha,
      };
    })
    .sort((a, b) => a.gameNumber - b.gameNumber);

  const tvPuzzles = Array.from(tvPuzzleMap.values())
    .map((ps) => ({
      gameNumber: ps.gameNumber,
      playersLoaded: unionSize(ps.playersLoaded, ps.playersGuessed),
      playersSolved: ps.playersSolved.size,
      playersFailed: ps.playersFailed.size,
    }))
    .sort((a, b) => a.gameNumber - b.gameNumber);

  const connectionsPuzzles = Array.from(connectionsPuzzleMap.values())
    .map((ps) => ({
      gameNumber: ps.gameNumber,
      playersLoaded: unionSize(ps.playersLoaded, ps.playersGuessed),
      playersSolved: ps.playersSolved.size,
      playersFailed: ps.playersFailed.size,
    }))
    .sort((a, b) => a.gameNumber - b.gameNumber);

  return {
    dau,
    puzzles,
    tvPuzzles,
    connectionsPuzzles,
    totalPlayers: overallPlayers.size,
    totalSharers: overallSharers.size,
  };
}

/**
 * Advanced analytics and alerts
 */
function computeAdvanced(events, analytics, settings) {
  const now = new Date();

  // Retention
  const users = new Map();
  for (const ev of events || []) {
    const { anon_id, created_at } = ev || {};
    if (!created_at || !anon_id) continue;
    const localYMD = toLocalDateYMD(created_at);
    if (!localYMD) continue;
    let u = users.get(anon_id);
    if (!u) {
      u = { firstLocalDay: localYMD, days: new Set() };
      users.set(anon_id, u);
    }
    const d0 = new Date(`${u.firstLocalDay}T00:00:00`);
    const dN = new Date(`${localYMD}T00:00:00`);
    const offset = Math.floor((dN.getTime() - d0.getTime()) / (24 * 3600 * 1000));
    u.days.add(offset);
  }
    let d1 = 0, d3 = 0, d7 = 0;
    let eligible1 = 0, eligible3 = 0, eligible7 = 0;
    for (const u of users.values()) {
      const d0 = new Date(`${u.firstLocalDay}T00:00:00`);
      const daysSinceFirst = Math.floor((now - d0) / (24 * 3600 * 1000));
      if (daysSinceFirst >= 1) { eligible1++; if (u.days.has(0) && u.days.has(1)) d1++; }
      if (daysSinceFirst >= 3) { eligible3++; if (u.days.has(0) && u.days.has(3)) d3++; }
      if (daysSinceFirst >= 7) { eligible7++; if (u.days.has(0) && u.days.has(7)) d7++; }
    }
    const retention = {
      d1: eligible1 > 0 ? d1 / eligible1 : 0,
      d3: eligible3 > 0 ? d3 / eligible3 : 0,
      d7: eligible7 > 0 ? d7 / eligible7 : 0,
    };

    const dates = (events || []).map(e => e.created_at).sort();
    console.log("event date range", dates[0], dates[dates.length - 1], "total:", dates.length);

    console.log("retention debug", { 
      totalUsers: users.size, 
      eligible1, eligible3, eligible7, 
      d1, d3, d7,
      sampleUser: [...users.values()][0]
    });

  // Real-time
  const activeSet = new Set();
  for (const ev of events || []) {
    const { anon_id, created_at } = ev || {};
    if (!anon_id || !created_at) continue;
    const ts = new Date(created_at).getTime();
    if (now.getTime() - ts <= 5 * 60 * 1000) activeSet.add(anon_id);
  }

  // DAU EMA + forecast
  const dauSeries = analytics.dau || [];
  const k = 2 / (Math.min(7, dauSeries.length) + 1);
  let ema = null;
  for (let i = 0; i < dauSeries.length; i++) {
    const x = dauSeries[i].dau;
    ema = ema == null ? x : x * k + ema * (1 - k);
  }
  const recent = dauSeries.slice(-7);
  let expectedTomorrow = null;
  if (recent.length >= 3) {
    const n = recent.length;
    const sumX = ((n - 1) * n) / 2;
    const sumY = recent.reduce((s, d) => s + d.dau, 0);
    const sumXY = recent.reduce((s, d, i) => s + i * d.dau, 0);
    const sumXX = recent.reduce((s, _d, i) => s + i * i, 0);
    const denom = n * sumXX - sumX * sumX || 1;
    const slope = (n * sumXY - sumX * sumY) / denom;
    const intercept = (sumY - slope * sumX) / n;
    expectedTomorrow = Math.max(0, intercept + slope * n);
  }

  // Churn & shares
  const loadedUsers = new Set();
  const guessedUsers = new Set();
  for (const ev of events || []) {
    if (!ev?.anon_id) continue;
    if (ev.event_type === "loaded") loadedUsers.add(ev.anon_id);
    if (ev.event_type === "guess") guessedUsers.add(ev.anon_id);
  }
  const churnRisk =
    loadedUsers.size > 0
      ? (loadedUsers.size - unionSize(guessedUsers, new Set())) / loadedUsers.size
      : 0;

  const puzzles = analytics.puzzles || [];
  const totalSolved = puzzles.reduce((s, p) => s + (p.playersSolved || 0), 0);
  const totalShares = puzzles.reduce((s, p) => s + (p.shares || 0), 0);
  const shareRate = totalSolved > 0 ? totalShares / totalSolved : 0;

  const last = dauSeries.slice(-2);
  const dauToday = last[1]?.dau || 0;
  const dauYesterday = last[0]?.dau || 0;
  const dauDeltaPct = dauYesterday > 0 ? ((dauToday - dauYesterday) / dauYesterday) * 100 : null;
  const dauMovieToday = last[1]?.dauMovie || 0;
  const dauMovieYesterday = last[0]?.dauMovie || 0;
  const dauTVToday = last[1]?.dauTV || 0;
  const dauTVYesterday = last[0]?.dauTV || 0;
  const dauConnectionsToday = last[1]?.dauConnections || 0;
  const dauConnectionsYesterday = last[0]?.dauConnections || 0;

  const sharesPerSolver = shareRate;
  const kFactor = sharesPerSolver * (dauDeltaPct != null ? Math.max(0, dauDeltaPct / 100) : 0);

  // Alerts with severity and actions
  const alerts = [];

  // Spike
  if (recent.length >= 5) {
    const mean = recent.reduce((s, d) => s + d.dau, 0) / recent.length;
    const variance =
      recent.reduce((s, d) => s + Math.pow(d.dau - mean, 2), 0) / recent.length;
    const std = Math.sqrt(variance);
    const sigma = std > 0 ? (dauToday - mean) / std : 0;
    if (sigma > settings.spikeSigma) {
      const severity = sigma > settings.spikeSigma * 1.5 ? "high" : "medium";
      alerts.push({
        kind: "spike",
        severity,
        message: `DAU spike ${sigma.toFixed(1)}σ above mean`,
        payload: { sigma: Number(sigma.toFixed(2)) },
        actions:
          severity === "high"
            ? [
                "Scale backend capacity (instances/concurrency) immediately.",
                "Verify referers/social posts; pin a high-conversion puzzle.",
              ]
            : [
                "Audit referrals (social, direct).",
                "Consider boosting share CTA to capitalize on spike.",
              ],
      });
    }
  }

  // Silent failure (low share rate)
  if (totalSolved > 0 && shareRate < settings.shareRateMin) {
    const severity =
      shareRate < settings.shareRateMin * 0.7 ? "high" : "medium";
    alerts.push({
      kind: "silent_failure",
      severity,
      message: `Share rate low: ${(shareRate * 100).toFixed(1)}%`,
      payload: { shareRate: Number((shareRate * 100).toFixed(1)) },
      actions:
        severity === "high"
          ? [
              "Make share button primary and auto-copy results on solve.",
              "Add brag line (attempt count, streak) and test CTA copy.",
            ]
          : [
              "Improve share affordance visibility.",
              "A/B test emoji string and share copy.",
            ],
    });
  }

  // Churn event
  if (churnRisk > settings.churnMax) {
    const severity =
      churnRisk > settings.churnMax * 1.25 ? "high" : "medium";
    alerts.push({
      kind: "churn",
      severity,
      message: `Churn risk: ${(churnRisk * 100).toFixed(1)}%`,
      payload: { churn: Number((churnRisk * 100).toFixed(1)) },
      actions:
        severity === "high"
          ? [
              "Reduce first-step friction: pre-fill input, visible skip hint.",
              "Tune actor #1 for recognizability; avoid ultra-niche picks.",
            ]
          : [
              "Add micro-hints after first wrong guess.",
              "Clarify skip behavior in placeholder text.",
            ],
    });
  }

  // Mispricing (per puzzle)
  const mispriced = puzzles.find(
    (p) =>
      (p.winRate ?? 1) < settings.mispriceWinRateMax &&
      (p.playersLoaded ?? 0) < settings.mispriceLiquidityMax
  );
  if (mispriced) {
    const severity =
      (mispriced.winRate ?? 1) < settings.mispriceWinRateMax * 0.8
        ? "high"
        : "medium";
    alerts.push({
      kind: "mispricing",
      severity,
      message: `Puzzle #${mispriced.gameNumber} mispriced (win ${(mispriced.winRate * 100).toFixed(0)}%, players ${mispriced.playersLoaded})`,
      payload: {
        gameNumber: mispriced.gameNumber,
        winRate: Number(((mispriced.winRate ?? 0) * 100).toFixed(0)),
        players: mispriced.playersLoaded ?? 0,
      },
      actions:
        severity === "high"
          ? [
              `Swap actor #2/#3 with more recognizable names for #${mispriced.gameNumber}.`,
              "Consider posting a soft hint on social.",
            ]
          : [
              "Review actor ordering for recognizability.",
              "Avoid niche titles on weekdays.",
            ],
    });
  }

  return {
    retention,
    realTimeActive: activeSet.size,
    ema7: ema,
    expectedTomorrow,
    churnRisk,
    kFactor,
    dauToday,
    dauYesterday,
    dauDeltaPct,
    dauMovieToday,
    dauMovieYesterday,
    dauTVToday,
    dauTVYesterday,
    dauConnectionsToday,
    dauConnectionsYesterday,
    shareRate,
    alerts,
  };
}

function filterEventsByLocalDay(events, whichDay) {
  if (!Array.isArray(events) || events.length === 0) return [];
  const todayYMD = toLocalDateYMD(new Date().toISOString());
  const d = new Date(`${todayYMD}T00:00:00`);
  const todayMillis = d.getTime();
  const yesterdayYMD = toLocalDateYMD(new Date(todayMillis - 24 * 3600 * 1000).toISOString());
  const target = whichDay === "yesterday" ? yesterdayYMD : todayYMD;
  return events.filter((e) => toLocalDateYMD(e?.created_at) === target);
}

// Per-puzzle win-rate table for one game type (rows are pre-filtered by caller).
function PuzzleWinRateTable({ title, rows }) {
  return (
    <div className="analytics-card analytics-card-wide">
      <h2>{title}</h2>
      <div style={{ width: "100%", maxHeight: 280, overflowY: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.82rem" }}>
          <thead style={{ position: "sticky", top: 0, background: "#0d0f15" }}>
            <tr style={{ color: "#6b7280", borderBottom: "1px solid #1f2937" }}>
              <th style={{ textAlign: "right", padding: "6px 8px" }}>#</th>
              <th style={{ textAlign: "left", padding: "6px 8px" }}>Title</th>
              <th style={{ textAlign: "right", padding: "6px 8px" }}>W</th>
              <th style={{ textAlign: "right", padding: "6px 8px" }}>L</th>
              <th style={{ textAlign: "right", padding: "6px 8px" }}>Win %</th>
            </tr>
          </thead>
          <tbody>
            {(rows || []).map((r) => {
              const pct = r.win_pct == null ? 0 : Number(r.win_pct);
              const c = pct >= 55 ? PALETTE.status.good : pct >= 40 ? PALETTE.status.warning : PALETTE.status.critical;
              return (
                <tr key={r.game_number} style={{ borderBottom: "1px solid #1a1f29" }}>
                  <td style={{ textAlign: "right", padding: "6px 8px" }}>{r.game_number}</td>
                  <td style={{ textAlign: "left", padding: "6px 8px", color: "#e5e7eb", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: 180 }}>{r.title || "—"}</td>
                  <td style={{ textAlign: "right", padding: "6px 8px" }}>{r.wins}</td>
                  <td style={{ textAlign: "right", padding: "6px 8px" }}>{r.losses}</td>
                  <td style={{ textAlign: "right", padding: "6px 8px", color: c }}>{pct.toFixed(0)}%</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// Real paying members — anon_id rows with an actual Stripe customer id
// attached (see routes/admin.js's /api/admin/premium-members: filtered on
// stripe_customer_id, not the premium/archive_access flags, since those
// flags can be true from causes other than a real subscription).
function PremiumMembersTable({ rows }) {
  return (
    <div className="analytics-card analytics-card-wide">
      <h2>Paying members ({(rows || []).length})</h2>
      <div style={{ width: "100%", maxHeight: 280, overflowY: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.82rem" }}>
          <thead style={{ position: "sticky", top: 0, background: "#0d0f15" }}>
            <tr style={{ color: "#6b7280", borderBottom: "1px solid #1f2937" }}>
              <th style={{ textAlign: "left", padding: "6px 8px" }}>Email</th>
              <th style={{ textAlign: "left", padding: "6px 8px" }}>Stripe customer</th>
              <th style={{ textAlign: "left", padding: "6px 8px" }}>Status</th>
              <th style={{ textAlign: "right", padding: "6px 8px" }}>Since</th>
            </tr>
          </thead>
          <tbody>
            {(rows || []).length === 0 && (
              <tr><td colSpan={4} style={{ padding: "10px 8px", color: "#6b7280" }}>No paying members yet.</td></tr>
            )}
            {(rows || []).map((r) => (
              <tr key={r.anon_id} style={{ borderBottom: "1px solid #1a1f29" }}>
                <td style={{ textAlign: "left", padding: "6px 8px", color: "#e5e7eb" }}>{r.email || "—"}</td>
                <td style={{ textAlign: "left", padding: "6px 8px", color: "#9ca3af", fontFamily: "monospace", fontSize: "0.75rem" }}>{r.stripe_customer_id}</td>
                <td style={{ textAlign: "left", padding: "6px 8px", color: r.premium ? PALETTE.status.good : PALETTE.status.critical }}>
                  {r.premium ? "Active" : "Cancelled"}
                </td>
                <td style={{ textAlign: "right", padding: "6px 8px", color: "#9ca3af" }}>
                  {r.created_at ? r.created_at.slice(0, 10) : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// Monthly DAU summary table, reused for the combined total and the TV-only breakdown.
// Last day-of-month for "YYYY-MM" — day 0 of the following month rolls back
// to the last day of the target month.
function daysInMonth(monthStr) {
  const [y, m] = monthStr.split("-").map(Number);
  return new Date(y, m, 0).getDate();
}

function MonthlyDauTable({ title, rows }) {
  const hasPartialMonth = (rows || []).some((m) => m.days < daysInMonth(m.month));
  return (
    <div className="analytics-card analytics-card-wide">
      <h2>{title}</h2>
      <div style={{ width: "100%", height: 260, overflowY: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.82rem" }}>
          <thead style={{ position: "sticky", top: 0, background: "#0d0f15" }}>
            <tr style={{ color: "#6b7280", borderBottom: "1px solid #1f2937" }}>
              <th style={{ textAlign: "left", padding: "6px 8px" }}>Month</th>
              <th style={{ textAlign: "right", padding: "6px 8px" }}>Avg DAU</th>
              <th style={{ textAlign: "right", padding: "6px 8px" }}>Peak</th>
              <th style={{ textAlign: "right", padding: "6px 8px" }}>Min</th>
              <th style={{ textAlign: "right", padding: "6px 8px" }}>Days</th>
            </tr>
          </thead>
          <tbody>
            {(rows || []).slice().reverse().map(m => {
              const [year, mon] = m.month.split("-");
              const label = new Date(Number(year), Number(mon) - 1, 1)
                .toLocaleString("en-US", { month: "long", year: "numeric" });
              const partial = m.days < daysInMonth(m.month);
              return (
                <tr key={m.month} style={{ borderBottom: "1px solid #0f172a" }}>
                  <td style={{ padding: "8px 8px", color: PALETTE.ink.primary }}>
                    {label}{partial && <span style={{ color: PALETTE.ink.muted }}> *</span>}
                  </td>
                  <td style={{ padding: "8px 8px", textAlign: "right", color: PALETTE.total, fontWeight: "600" }}>{m.avg}</td>
                  <td style={{ padding: "8px 8px", textAlign: "right", color: PALETTE.status.good }}>{m.peak}</td>
                  <td style={{ padding: "8px 8px", textAlign: "right", color: PALETTE.status.critical }}>{m.min}</td>
                  <td style={{ padding: "8px 8px", textAlign: "right", color: PALETTE.ink.muted }}>
                    {m.days}/{daysInMonth(m.month)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {hasPartialMonth && (
        <div style={{ color: "#4b5563", fontSize: "0.7rem", marginTop: 6 }}>
          * still in progress this month — Avg/Peak/Min only reflect the days
          actually elapsed so far (Days column), not the full month.
        </div>
      )}
    </div>
  );
}

function PuzzleScheduler({ adminKey }) {
  const [puzzles, setPuzzles] = useState([]);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState([]);
  const [swapping, setSwapping] = useState(false);
  const [swapMsg, setSwapMsg] = useState(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("upcoming");
  const [showUnscheduled, setShowUnscheduled] = useState(false);
  const [difficulties, setDifficulties] = useState(() => {
    try { return JSON.parse(localStorage.getItem("castme-difficulty-tags") || "{}"); }
    catch { return {}; }
  });

  function setDifficulty(gameNumber, val) {
    setDifficulties(prev => {
      const next = { ...prev, [gameNumber]: val };
      localStorage.setItem("castme-difficulty-tags", JSON.stringify(next));
      return next;
    });
  }

  const DIFF_LABELS = { easy: { label: "Easy", color: "#4ade80" }, medium: { label: "Med", color: "#facc15" }, hard: { label: "Hard", color: "#f87171" } };

  const today = new Date().toISOString().slice(0, 10);

  useEffect(() => {
    if (!adminKey) return;
    setLoading(true);
    fetch(`${ADMIN_API_BASE}/api/admin/puzzles`, {
      headers: { "x-admin-key": adminKey },
    })
      .then(r => r.json())
      .then(d => setPuzzles(d.puzzles || []))
      .catch(console.error)
      .finally(() => setLoading(false));
  }, [adminKey]);

  function toggleSelect(gameNumber) {
    setSelected(prev => {
      if (prev.includes(gameNumber)) return prev.filter(n => n !== gameNumber);
      if (prev.length >= 2) return [prev[1], gameNumber];
      return [...prev, gameNumber];
    });
    setSwapMsg(null);
  }

  async function handleSwap() {
    if (selected.length !== 2) return;
    const [a, b] = selected;
    setSwapping(true);
    setSwapMsg(null);
    try {
      const res = await fetch(`${ADMIN_API_BASE}/api/admin/puzzles/swap`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-admin-key": adminKey },
        body: JSON.stringify({ a, b }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Swap failed");
      setSwapMsg({ ok: true, text: `Swapped #${a} ↔ #${b}` });
      setSelected([]);
      setPuzzles(prev => {
        const pA = prev.find(p => p.gameNumber === a);
        const pB = prev.find(p => p.gameNumber === b);
        return prev.map(p => {
          if (p.gameNumber === a) return { ...pB, gameNumber: a, date: pA.date };
          if (p.gameNumber === b) return { ...pA, gameNumber: b, date: pB.date };
          return p;
        });
      });
    } catch (e) {
      setSwapMsg({ ok: false, text: e.message });
    } finally {
      setSwapping(false);
    }
  }

  const s = {
    wrap: { fontFamily: "monospace", fontSize: "0.82rem" },
    toolbar: { display: "flex", gap: "10px", alignItems: "center", marginBottom: "14px", flexWrap: "wrap" },
    filterBtn: (active) => ({
      padding: "4px 12px", borderRadius: "999px", border: "1px solid #374151",
      background: active ? "#4f46e5" : "transparent", color: active ? "#fff" : "#9ca3af",
      cursor: "pointer", fontSize: "0.78rem",
    }),
    swapBtn: {
      padding: "6px 16px", borderRadius: "8px", border: "none",
      background: selected.length === 2 ? "#4f46e5" : "#1f2937",
      color: selected.length === 2 ? "#fff" : "#6b7280",
      cursor: selected.length === 2 ? "pointer" : "default",
      fontWeight: "600", fontSize: "0.82rem",
      opacity: swapping ? 0.6 : 1,
    },
    table: { width: "100%", borderCollapse: "collapse" },
    th: { textAlign: "left", padding: "6px 10px", borderBottom: "1px solid #1f2937", color: "#6b7280", fontWeight: "400" },
    row: (p) => ({
      background: selected.includes(p.gameNumber)
        ? "rgba(99,102,241,0.12)"
        : p.date === today
          ? "rgba(250,204,21,0.05)"
          : "transparent",
      cursor: "pointer",
      borderBottom: "1px solid #0f172a",
    }),
    td: { padding: "7px 10px" },
    badge: (type) => ({
      display: "inline-block", padding: "1px 7px", borderRadius: "999px", fontSize: "0.7rem", fontWeight: "600",
      background: type === "today" ? "rgba(250,204,21,0.15)" : type === "past" ? "rgba(100,100,100,0.15)" : "rgba(99,102,241,0.15)",
      color: type === "today" ? "#fbbf24" : type === "past" ? "#6b7280" : "#818cf8",
    }),
    selDot: { display: "inline-block", width: "10px", height: "10px", borderRadius: "50%", background: "#6366f1", marginRight: "6px" },
  };

  const searchFiltered = puzzles.filter(p =>
    !search || p.title?.toLowerCase().includes(search.toLowerCase()) || String(p.gameNumber).includes(search)
  );
  const filtered = searchFiltered.filter(p => {
    if (showUnscheduled) return !p.date;
    if (filter === "upcoming") return p.date && p.date >= today;
    if (filter === "past") return p.date && p.date < today;
    return p.date;
  });

  return (
    <div style={s.wrap}>
      <div style={s.toolbar}>
        {["upcoming", "past", "all"].map(f => (
          <button key={f} style={s.filterBtn(filter === f && !showUnscheduled)} onClick={() => { setFilter(f); setShowUnscheduled(false); }}>
            {f.charAt(0).toUpperCase() + f.slice(1)}
          </button>
        ))}
        <button style={s.filterBtn(showUnscheduled)} onClick={() => setShowUnscheduled(v => !v)}>
          Unscheduled
        </button>
        <input
          type="text"
          placeholder="Search…"
          value={search}
          onChange={e => setSearch(e.target.value)}
          style={{ padding: "4px 8px", borderRadius: "6px", border: "1px solid #374151", background: "#0f172a", color: "inherit", fontSize: "0.78rem", width: 120 }}
        />
        <span style={{ flex: 1 }} />
        {selected.length > 0 && (
          <span style={{ color: "#818cf8", fontSize: "0.78rem" }}>
            {selected.map(n => `#${n}`).join(" + ")} selected
          </span>
        )}
        <button style={s.swapBtn} onClick={handleSwap} disabled={selected.length !== 2 || swapping}>
          {swapping ? "Swapping…" : "Swap dates"}
        </button>
        {selected.length > 0 && (
          <button style={{ ...s.filterBtn(false), borderColor: "transparent", color: "#f87171" }}
            onClick={() => { setSelected([]); setSwapMsg(null); }}>
            Clear
          </button>
        )}
      </div>

      {swapMsg && (
        <div style={{
          padding: "8px 14px", borderRadius: "8px", marginBottom: "12px", fontSize: "0.82rem",
          background: swapMsg.ok ? "rgba(34,197,94,0.1)" : "rgba(239,68,68,0.1)",
          border: `1px solid ${swapMsg.ok ? "rgba(34,197,94,0.3)" : "rgba(239,68,68,0.3)"}`,
          color: swapMsg.ok ? "#4ade80" : "#f87171",
        }}>
          {swapMsg.text}
        </div>
      )}

      {loading && <p style={{ color: "#6b7280" }}>Loading…</p>}

      {!loading && (
        <>
          <p style={{ color: "#6b7280", marginBottom: "10px" }}>
            {filtered.length} puzzles · click two to swap their dates
          </p>
          <table style={s.table}>
            <thead>
              <tr>
                <th style={s.th}></th>
                <th style={s.th}>#</th>
                <th style={s.th}>Date</th>
                <th style={s.th}>Movie</th>
                <th style={s.th}>Year</th>
                <th style={s.th}>Difficulty</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map(p => {
                const isPast = p.date && p.date < today;
                const isToday = p.date === today;
                const isSelected = selected.includes(p.gameNumber);
                const diff = difficulties[p.gameNumber];
                return (
                  <tr key={p.gameNumber} style={s.row(p)} onClick={() => toggleSelect(p.gameNumber)}>
                    <td style={s.td}>{isSelected ? <span style={s.selDot} /> : null}</td>
                    <td style={{ ...s.td, color: "#9ca3af" }}>{p.gameNumber}</td>
                    <td style={s.td}>
                      {p.date || <span style={{ color: "#374151" }}>—</span>}{" "}
                      {isToday && <span style={s.badge("today")}>today</span>}
                      {isPast && !isToday && <span style={s.badge("past")}>past</span>}
                    </td>
                    <td style={{ ...s.td, color: isPast ? "#6b7280" : "#e5e7eb" }}>
                      {p.title || <span style={{ color: "#374151" }}>—</span>}
                    </td>
                    <td style={{ ...s.td, color: "#6b7280" }}>{p.year || "—"}</td>
                    <td style={s.td} onClick={e => e.stopPropagation()}>
                      <select
                        value={diff || ""}
                        onChange={e => setDifficulty(p.gameNumber, e.target.value)}
                        style={{ fontSize: "0.72rem", padding: "2px 4px", borderRadius: "6px", border: "1px solid #374151", background: "#0f172a", color: diff ? DIFF_LABELS[diff]?.color : "#6b7280", cursor: "pointer" }}
                      >
                        <option value="">Tag</option>
                        <option value="easy">Easy</option>
                        <option value="medium">Med</option>
                        <option value="hard">Hard</option>
                      </select>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}

export default function AnalyticsDashboard() {
  const [adminKeyInput, setAdminKeyInput] = useState("");
  const [adminKey, setAdminKey] = useState(() => localStorage.getItem("casted_admin_key") || "");
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(false);
  const [authError, setAuthError] = useState("");
  const [fetchError, setFetchError] = useState("");
  const [dayView, setDayView] = useState("today");
  const [activeTab, setActiveTab] = useState("analytics");

  const [pushSending, setPushSending] = useState(false);
  const [pushMsg, setPushMsg] = useState("");
  const [pushTitle, setPushTitle] = useState("CastMe 🎬");
  const [pushBody, setPushBody] = useState("Today's puzzle is ready. Keep your streak alive.");

  // Settings state
  const [settings, setSettings] = useState(() => {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      return raw ? { ...DEFAULT_SETTINGS, ...JSON.parse(raw) } : DEFAULT_SETTINGS;
    } catch {
      return DEFAULT_SETTINGS;
    }
  });
  const [showSettings, setShowSettings] = useState(false);

  // Dismissed alerts fingerprints
  const [dismissed, setDismissed] = useState(() => {
    try {
      const raw = localStorage.getItem(DISMISSED_KEY);
      return raw ? new Set(JSON.parse(raw)) : new Set();
    } catch {
      return new Set();
    }
  });

  const hasAuth = !!adminKey;

  useEffect(() => {
    if (!adminKey) return;
    loadEvents(adminKey);
  }, [adminKey]);

  // Crossover needs full history (movie mode predates TV by months), not the
  // 60-day window the rest of the dashboard uses for DAU/retention — so it
  // gets its own fetch rather than reusing `events`.
  const [crossoverEvents, setCrossoverEvents] = useState([]);
  useEffect(() => {
    if (!adminKey) return;
    fetch(`${ADMIN_API_BASE}/api/admin/events?days=3650`, {
      headers: { "x-admin-key": adminKey },
    })
      .then((r) => (r.ok ? r.json() : { events: [] }))
      .then((d) => setCrossoverEvents(d.events || []))
      .catch(() => setCrossoverEvents([]));
  }, [adminKey]);

  const [puzzleWinRates, setPuzzleWinRates] = useState([]);

  useEffect(() => {
    if (!adminKey) return;
    fetch(`${ADMIN_API_BASE}/api/admin/puzzle-winrates`, {
      headers: { "x-admin-key": adminKey },
    })
      .then((r) => (r.ok ? r.json() : { rows: [] }))
      .then((d) => setPuzzleWinRates(d.rows || []))
      .catch(() => setPuzzleWinRates([]));
  }, [adminKey]);

  // The three puzzle numbers actually live right now, *for this browser's
  // own timezone* — the same `day=today&tz=...` player-facing endpoints a
  // real visitor's client calls, not an admin-only route. This is what
  // "today" on this dashboard corresponds to, and it rolls over to the
  // next set of numbers at this same local midnight (see toLocalDateYMD).
  const localTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const [todaysPuzzleNumbers, setTodaysPuzzleNumbers] = useState({ movie: null, tv: null, connections: null });

  useEffect(() => {
    if (!adminKey) return;
    const tzParam = `tz=${encodeURIComponent(localTz)}&source=admin-dashboard`;
    Promise.all([
      fetch(`${ADMIN_API_BASE}/api/puzzle?day=today&${tzParam}`).then((r) => (r.ok ? r.json() : null)),
      fetch(`${ADMIN_API_BASE}/api/tv/puzzle?day=today&${tzParam}`).then((r) => (r.ok ? r.json() : null)),
      fetch(`${ADMIN_API_BASE}/api/connections/puzzle?day=today&${tzParam}`).then((r) => (r.ok ? r.json() : null)),
    ])
      .then(([movie, tv, connections]) => {
        setTodaysPuzzleNumbers({
          movie: movie?.gameNumber ?? null,
          tv: tv?.gameNumber ?? null,
          connections: connections?.gameNumber ?? null,
        });
      })
      .catch(() => setTodaysPuzzleNumbers({ movie: null, tv: null, connections: null }));
  }, [adminKey, localTz]);

  // Monthly DAU summary — a real SQL aggregation over full history (see
  // migrations/..._add-monthly-dau-stats-function.js), not the 60-day-capped
  // `events` fetch used everywhere else on this dashboard. viewer_tz keeps
  // month boundaries consistent with the rest of the dashboard's local-day
  // convention. Normalized here into the shape MonthlyDauTable expects.
  const [monthlyDauByType, setMonthlyDauByType] = useState({});
  useEffect(() => {
    if (!adminKey) return;
    fetch(`${ADMIN_API_BASE}/api/admin/monthly-dau?tz=${encodeURIComponent(localTz)}`, {
      headers: { "x-admin-key": adminKey },
    })
      .then((r) => (r.ok ? r.json() : { rows: [] }))
      .then((d) => {
        const byType = {};
        for (const row of d.rows || []) {
          if (!byType[row.game_type]) byType[row.game_type] = [];
          byType[row.game_type].push({
            month: row.month.slice(0, 7),
            avg: row.avg_dau,
            peak: row.peak_dau,
            min: row.min_dau,
            days: row.days_with_activity,
          });
        }
        setMonthlyDauByType(byType);
      })
      .catch(() => setMonthlyDauByType({}));
  }, [adminKey, localTz]);

  // Real paying members — see PremiumMembersTable's comment above.
  const [premiumMembers, setPremiumMembers] = useState([]);
  useEffect(() => {
    if (!adminKey) return;
    fetch(`${ADMIN_API_BASE}/api/admin/premium-members`, {
      headers: { "x-admin-key": adminKey },
    })
      .then((r) => (r.ok ? r.json() : { rows: [] }))
      .then((d) => setPremiumMembers(d.rows || []))
      .catch(() => setPremiumMembers([]));
  }, [adminKey]);

  async function loadEvents(key) {
    try {
      setLoading(true);
      setFetchError("");

      const res = await fetch(`${ADMIN_API_BASE}/api/admin/events?days=60`, {
        headers: { "x-admin-key": key },
      });

      if (res.status === 401) {
        setAuthError("Invalid admin key");
        setEvents([]);
        return;
      }

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `Failed to fetch analytics (${res.status})`);
      }

      const data = await res.json();
      setEvents(data.events || []);
      setAuthError("");
    } catch (err) {
      console.error(err);
      setFetchError(err.message || "Failed to load analytics");
    } finally {
      setLoading(false);
    }
  }

  function handleSubmitKey(e) {
    e.preventDefault();
    if (!adminKeyInput.trim()) return;
    localStorage.setItem("casted_admin_key", adminKeyInput.trim());
    setAdminKey(adminKeyInput.trim());
    setAuthError("");
  }

  function updateSetting(name, value) {
    setSettings((prev) => {
      const next = { ...prev, [name]: value };
      try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  }

  function dismissAlert(fp) {
    setDismissed((prev) => {
      const next = new Set(prev);
      next.add(fp);
      try {
        localStorage.setItem(DISMISSED_KEY, JSON.stringify(Array.from(next)));
      } catch {}
      return next;
    });
  }

  function restoreDismissals() {
    setDismissed(() => {
      try {
        localStorage.removeItem(DISMISSED_KEY);
      } catch {}
      return new Set();
    });
  }

  const analyticsFull = useMemo(() => groupAnalytics(events), [events]);
  const dayOverDayRetention = useMemo(() => computeDayOverDayRetention(events, 14), [events]);
  const filteredEvents = useMemo(
    () => filterEventsByLocalDay(events, dayView),
    [events, dayView]
  );
  const analyticsDay = useMemo(() => groupAnalytics(filteredEvents), [filteredEvents]);
  const advFull = useMemo(
    () => computeAdvanced(events, analyticsFull, settings),
    [events, analyticsFull, settings]
  );
  const crossover = useMemo(() => computeCrossover(crossoverEvents), [crossoverEvents]);
  // Was previously recomputed inline in JSX on every render (including
  // renders that don't change filteredEvents, e.g. toggling settings).
  const playerLocations = useMemo(() => {
    const countryCounts = new Map();
    const countedForCountry = new Set();
    for (const ev of filteredEvents || []) {
      const geo = ev.meta?.geo;
      if (ev.anon_id && geo?.country && !countedForCountry.has(ev.anon_id)) {
        countedForCountry.add(ev.anon_id);
        countryCounts.set(geo.country, (countryCounts.get(geo.country) || 0) + 1);
      }
    }
    const topCountries = Array.from(countryCounts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 8);
    return { countryCounts, playerCount: countedForCountry.size, countries: countryCounts.size, topCountries };
  }, [filteredEvents]);

  if (!hasAuth) {
    return (
      <div className="analytics-wrapper">
        <div className="analytics-card">
          <h1 className="analytics-title">CASTME Analytics</h1>
          <p className="analytics-subtitle">Admin access only. Enter your admin key.</p>
          <form onSubmit={handleSubmitKey} className="analytics-form">
            <input
              type="password"
              placeholder="Admin key"
              value={adminKeyInput}
              onChange={(e) => setAdminKeyInput(e.target.value)}
              className="analytics-input"
            />
            <button type="submit" className="analytics-button">Enter</button>
          </form>
          {authError && <p className="analytics-error">Auth error: {authError}</p>}
        </div>
      </div>
    );
  }

  const dauToday = advFull.dauToday ?? 0;
  const dauYesterday = advFull.dauYesterday ?? 0;
  const localNowLabel = new Date().toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

  return (
    <div className="analytics-wrapper">
      <div className="analytics-header-row">
        <div>
          <h1 className="analytics-title">CASTME Analytics</h1>
          <p className="analytics-subtitle">
            {dayView === "today" ? "Today" : "Yesterday"} ({localTz}) · {filteredEvents.length} events
          </p>
          {authError && <p className="analytics-error">Auth error: {authError}</p>}
        </div>
        <div className="analytics-header-actions">
          <select
            value={dayView}
            onChange={(e) => setDayView(e.target.value)}
            className="analytics-select"
          >
            <option value="today">Today ({localTz})</option>
            <option value="yesterday">Yesterday ({localTz})</option>
          </select>
          <button
            className="analytics-button subtle"
            onClick={() => loadEvents(adminKey)}
            disabled={loading}
            title="Manual refresh"
          >
            {loading ? "Refreshing..." : "Refresh"}
          </button>
          <button
            className="analytics-button subtle"
            onClick={() => {
              const next = window.prompt("Enter admin key:");
              if (next && next.trim()) {
                localStorage.setItem("casted_admin_key", next.trim());
                setAdminKey(next.trim());
                setAuthError("");
              }
            }}
            title="Change admin key"
          >
            Change key
          </button>
          <button
            className="analytics-button subtle"
            onClick={() => setShowSettings((v) => !v)}
            title="Settings"
          >
            {showSettings ? "Hide settings" : "Settings"}
          </button>
        </div>
      </div>

      {fetchError && <p className="analytics-error">Error: {fetchError}</p>}

      <p className="analytics-utc-note">
        All dates and day/month boundaries below use <strong>your browser's timezone</strong>{" "}
        ({localTz}, currently {localNowLabel}) — they roll over to the next puzzle at your local
        midnight. Today's puzzles: 🎬 #{todaysPuzzleNumbers.movie ?? "…"} · 📺 #{todaysPuzzleNumbers.tv ?? "…"} · 🧩 #{todaysPuzzleNumbers.connections ?? "…"}
      </p>

      {/* Tab switcher */}
      {["analytics", "scheduler", "tv-scheduler", "six-degrees-scheduler", "difficulty", "traffic", "feedback"].map(tab => (
        <button
          key={tab}
          className={`analytics-button${activeTab === tab ? "" : " subtle"}`}
          onClick={() => setActiveTab(tab)}
          style={{ textTransform: "capitalize" }}
        >
        {tab === "analytics" ? "📊 Analytics"
        : tab === "scheduler" ? "🎬 Scheduler"
        : tab === "tv-scheduler" ? "📺 TV Scheduler"
        : tab === "six-degrees-scheduler" ? "🎯 6 Degrees"
        : tab === "traffic" ? "🔗 Traffic"
        : tab === "feedback" ? "💬 Feedback"
        : "🎯 Difficulty"}
        </button>
      ))}

      {activeTab === "scheduler" && (
        <PuzzleScheduler adminKey={adminKey} />
      )}

      {activeTab === "tv-scheduler" && (
        <div className="analytics-card" style={{ marginTop: 0 }}>
          <h2 style={{ marginBottom: 16 }}>📺 TV Puzzle Scheduler</h2>
          <TVScheduler adminKey={adminKey} />
        </div>
      )}

      {activeTab === "six-degrees-scheduler" && (
        <SixDegreesScheduler adminKey={adminKey} />
      )}

      {activeTab === "difficulty" && (
        <div className="analytics-card" style={{ marginTop: 0 }}>
          <h2 style={{ marginBottom: 16 }}>🎯 Puzzle Difficulty Predictor</h2>
          <DifficultyPredictor adminKey={adminKey} />
        </div>
      )}

      {activeTab === "traffic" && (
        <TrafficSources adminKey={adminKey} />
      )}

      {activeTab === "feedback" && (
        <div className="analytics-card" style={{ marginTop: 0 }}>
          <h2 style={{ marginBottom: 16 }}>💬 Feedback Moderation</h2>
          <FeedbackModeration adminKey={adminKey} />
        </div>
      )}

      {activeTab === "scheduler" && (
        <div className="analytics-card" style={{ marginTop: 20 }}>
          <h2>Push notifications</h2>
          <p className="analytics-subtitle" style={{ marginBottom: 12 }}>
            Send today's puzzle notification to all subscribers immediately.
          </p>
          <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 12 }}>
            <input
              type="text"
              value={pushTitle}
              onChange={e => setPushTitle(e.target.value)}
              placeholder="Notification title"
              style={{ padding: "8px", borderRadius: 8, border: "1px solid rgba(255,255,255,0.15)", background: "#1e293b", color: "inherit", fontSize: "0.85rem" }}
            />
            <textarea
              value={pushBody}
              onChange={e => setPushBody(e.target.value)}
              placeholder="Notification body"
              rows={2}
              style={{ padding: "8px", borderRadius: 8, border: "1px solid rgba(255,255,255,0.15)", background: "#1e293b", color: "inherit", fontSize: "0.85rem", resize: "vertical" }}
            />
          </div>
          <button
            className="analytics-button"
            disabled={pushSending}
            onClick={async () => {
              setPushSending(true);
              setPushMsg("");
              try {
                const res = await fetch(`${ADMIN_API_BASE}/api/push/send-daily`, {
                  method: "POST",
                  headers: { "x-admin-key": adminKey, "Content-Type": "application/json" },
                  body: JSON.stringify({ title: pushTitle, body: pushBody }),
                });
                const data = await res.json();
                setPushMsg(`✓ Sent to ${data.sent}/${data.total} subscribers`);
              } catch {
                setPushMsg("Failed to send");
              } finally {
                setPushSending(false);
              }
            }}
          >
            {pushSending ? "Sending…" : "Send now"}
          </button>
          {pushMsg && <p style={{ marginTop: 8, fontSize: "0.85rem" }}>{pushMsg}</p>}
        </div>
      )}

      
    {activeTab === "analytics" && (
      <>
      {/* Settings panel */}
      {showSettings && (
        <div className="analytics-card">
          <h2>Alert thresholds</h2>
          <div className="analytics-grid">
            <div className="analytics-card">
              <label>
                <div className="analytics-subtitle">Share rate minimum (%)</div>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  max="100"
                  value={(settings.shareRateMin * 100).toFixed(1)}
                  onChange={(e) => updateSetting("shareRateMin", Math.max(0, Math.min(1, Number(e.target.value) / 100)))}
                  className="analytics-input"
                />
              </label>
            </div>
            <div className="analytics-card">
              <label>
                <div className="analytics-subtitle">Churn maximum (%)</div>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  max="100"
                  value={(settings.churnMax * 100).toFixed(1)}
                  onChange={(e) => updateSetting("churnMax", Math.max(0, Math.min(1, Number(e.target.value) / 100)))}
                  className="analytics-input"
                />
              </label>
            </div>
            <div className="analytics-card">
              <label>
                <div className="analytics-subtitle">Spike sigma (σ)</div>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  max="10"
                  value={settings.spikeSigma}
                  onChange={(e) => updateSetting("spikeSigma", Math.max(0, Number(e.target.value)))}
                  className="analytics-input"
                />
              </label>
            </div>
            <div className="analytics-card">
              <label>
                <div className="analytics-subtitle">Mispricing win rate max (%)</div>
                <input
                  type="number"
                  step="1"
                  min="0"
                  max="100"
                  value={(settings.mispriceWinRateMax * 100).toFixed(0)}
                  onChange={(e) => updateSetting("mispriceWinRateMax", Math.max(0, Math.min(1, Number(e.target.value) / 100)))}
                  className="analytics-input"
                />
              </label>
            </div>
            <div className="analytics-card">
              <label>
                <div className="analytics-subtitle">Mispricing liquidity max (players)</div>
                <input
                  type="number"
                  step="1"
                  min="0"
                  max="100000"
                  value={settings.mispriceLiquidityMax}
                  onChange={(e) => updateSetting("mispriceLiquidityMax", Math.max(0, Number(e.target.value)))}
                  className="analytics-input"
                />
              </label>
            </div>
          </div>
          <div style={{ marginTop: 8 }}>
            <button className="analytics-button subtle" onClick={() => setSettings(DEFAULT_SETTINGS)}>
              Reset thresholds
            </button>
            <button className="analytics-button subtle" onClick={restoreDismissals} style={{ marginLeft: 8 }}>
              Restore dismissed alerts
            </button>
          </div>
        </div>
      )}

      {/* Market Summary */}
      <div className="analytics-grid">
      {/* DAU Today vs Yesterday */}
      <div className="analytics-card">
        <h2>DAU Today vs Yesterday</h2>
        <div style={{ display: "flex", alignItems: "baseline", gap: 10, marginTop: 10 }}>
          <span style={{ fontSize: "2.2rem", fontWeight: 700, color: PALETTE.ink.primary, fontVariantNumeric: "tabular-nums", lineHeight: 1 }}>
            {dauToday}
          </span>
          {advFull.dauDeltaPct != null && (
            <span style={{
              fontSize: "0.78rem", fontWeight: 700, padding: "2px 9px", borderRadius: 999,
              color: advFull.dauDeltaPct >= 0 ? PALETTE.status.good : PALETTE.status.critical,
              background: advFull.dauDeltaPct >= 0 ? "rgba(12,163,12,0.14)" : "rgba(208,59,59,0.14)",
            }}>
              {advFull.dauDeltaPct >= 0 ? "▲" : "▼"} {Math.abs(advFull.dauDeltaPct).toFixed(1)}%
            </span>
          )}
        </div>
        <div style={{ color: PALETTE.ink.muted, fontSize: "0.78rem", marginTop: 2 }}>
          vs {dauYesterday} yesterday
        </div>
        <ul className="analytics-list" style={{ marginTop: 12 }}>
          <li><span>🎬 Movie Today</span><span>{advFull.dauMovieToday ?? 0}</span></li>
          <li><span>🎬 Movie Yesterday</span><span>{advFull.dauMovieYesterday ?? 0}</span></li>
          <li><span>📺 TV Today</span><span>{advFull.dauTVToday ?? 0}</span></li>
          <li><span>📺 TV Yesterday</span><span>{advFull.dauTVYesterday ?? 0}</span></li>
          <li><span>🧩 Connections Today</span><span>{advFull.dauConnectionsToday ?? 0}</span></li>
          <li><span>🧩 Connections Yesterday</span><span>{advFull.dauConnectionsYesterday ?? 0}</span></li>
        </ul>
      </div>
        <div className="analytics-card">
          <h2>7‑day DAU EMA</h2>
          <ul className="analytics-list">
            <li><span>EMA</span><span>{advFull.ema7 == null ? "—" : advFull.ema7.toFixed(1)}</span></li>
            <li><span>Real-time (5 min)</span><span>{advFull.realTimeActive}</span></li>
          </ul>
        </div>
        {/* Day-over-day return */}
        <div className="analytics-card analytics-card-wide">
          <h2>Day-over-day return</h2>
          <div style={{ width: "100%", maxHeight: 260, overflowY: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.82rem" }}>
              <thead style={{ position: "sticky", top: 0, background: "#0d0f15" }}>
                <tr style={{ color: "#6b7280", borderBottom: "1px solid #1f2937" }}>
                  <th style={{ textAlign: "left", padding: "6px 8px" }}>Day</th>
                  <th style={{ textAlign: "right", padding: "6px 8px" }}>Played</th>
                  <th style={{ textAlign: "right", padding: "6px 8px" }}>Returned</th>
                  <th style={{ textAlign: "right", padding: "6px 8px" }}>Return %</th>
                </tr>
              </thead>
              <tbody>
                {(dayOverDayRetention || []).map((r, i) => {
                  const incomplete = i === 0;
                  const pctColor = r.pct >= 40 ? PALETTE.status.good : r.pct >= 18 ? PALETTE.status.warning : PALETTE.status.critical;
                  return (
                    <tr key={r.day} style={{ borderBottom: "1px solid #1a1f29" }}>
                      <td style={{ textAlign: "left", padding: "6px 8px", color: "#9ca3af" }}>
                        {formatDateShort(r.day)}{incomplete && <span style={{ color: "#374151" }}> *</span>}
                      </td>
                      <td style={{ textAlign: "right", padding: "6px 8px" }}>{r.played}</td>
                      <td style={{ textAlign: "right", padding: "6px 8px" }}>{r.returned}</td>
                      <td style={{ textAlign: "right", padding: "6px 8px", color: incomplete ? "#374151" : pctColor }}>
                        {incomplete ? "—" : `${r.pct.toFixed(1)}%`}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div style={{ color: "#4b5563", fontSize: "0.7rem", marginTop: 6 }}>
            * latest day incomplete — next day still in progress
          </div>
        </div>

        {/* Per-puzzle win rate — split by game type */}
        <PuzzleWinRateTable
          title="Per-puzzle win rate — Movies"
          rows={(puzzleWinRates || []).filter((r) => r.game_type === "movie")}
        />
        <PuzzleWinRateTable
          title="Per-puzzle win rate — TV Shows"
          rows={(puzzleWinRates || []).filter((r) => r.game_type === "tv")}
        />
        {/* Movie / TV crossover */}
        <div className="analytics-card analytics-card-wide">
          <h2>Movie / TV crossover</h2>
          {!crossover.tvLaunch ? (
            <p style={{ color: "#6b7280", fontSize: "0.85rem" }}>No TV plays yet.</p>
          ) : (
            <>
              <div style={{ display: "flex", gap: "1.5rem", flexWrap: "wrap" }}>
                {[
                  { label: "All-time", d: crossover.allTime },
                  { label: `Fair (joined ≥ ${crossover.tvLaunch})`, d: crossover.fair },
                ].map((blk) => {
                  const t = blk.d.total || 1;
                  const pct = (n) => `${Math.round((100 * n) / t)}%`;
                  return (
                    <div key={blk.label} style={{ flex: 1, minWidth: 220 }}>
                      <div style={{ color: "#9ca3af", fontSize: "0.72rem", marginBottom: 6, textTransform: "uppercase", letterSpacing: 0.5 }}>{blk.label}</div>
                      <ul className="analytics-list">
                        <li><span>Played both</span><span style={{ color: PALETTE.status.good }}>{blk.d.both} <small style={{ color: PALETTE.ink.muted }}>({pct(blk.d.both)})</small></span></li>
                        <li><span>🎬 Movie only</span><span style={{ color: PALETTE.movie }}>{blk.d.movieOnly} <small style={{ color: PALETTE.ink.muted }}>({pct(blk.d.movieOnly)})</small></span></li>
                        <li><span>📺 TV only</span><span style={{ color: PALETTE.tv }}>{blk.d.tvOnly} <small style={{ color: PALETTE.ink.muted }}>({pct(blk.d.tvOnly)})</small></span></li>
                        <li style={{ borderTop: "1px solid #1f2937", marginTop: 4, paddingTop: 4 }}><span>Total</span><span>{blk.d.total}</span></li>
                      </ul>
                    </div>
                  );
                })}
              </div>
              <div style={{ color: "#4b5563", fontSize: "0.7rem", marginTop: 8 }}>
                "Fair" counts only players who first appeared on/after TV launched, so movie's head start doesn't inflate movie-only. "Played" = finished a game.
              </div>
            </>
          )}
        </div>
        {/* Real paying members (stripe_customer_id-backed, not the premium/archive_access flags) */}
        <PremiumMembersTable rows={premiumMembers} />
        {/* Monthly DAU summary — full history, per mode */}
        <MonthlyDauTable title="Monthly DAU summary — Total" rows={monthlyDauByType.total} />
        <MonthlyDauTable title="Monthly DAU summary — Movies" rows={monthlyDauByType.movie} />
        <MonthlyDauTable title="Monthly DAU summary — TV Shows" rows={monthlyDauByType.tv} />
        <MonthlyDauTable title="Monthly DAU summary — Connections" rows={monthlyDauByType.connections} />
      </div>

      {/* DAU trend */}
      <div className="analytics-card">
        <h2>DAU trend (last 14 days)</h2>
        <div style={{ width: "100%", height: 240 }}>
          <ResponsiveContainer>
            <LineChart data={(analyticsFull.dau || []).slice(-14)}>
              <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
              <XAxis dataKey="date" tickFormatter={formatDateShort} />
              <YAxis allowDecimals={false} />
              <Tooltip labelFormatter={(v) => formatDateShort(v)} />
              <Legend />
              <Line type="monotone" dataKey="dau" stroke={PALETTE.total} strokeWidth={2} dot={{ r: 3 }} name="Total" />
              <Line type="monotone" dataKey="dauMovie" stroke={PALETTE.movie} strokeWidth={2} dot={{ r: 3 }} name="🎬 Movie" />
              <Line type="monotone" dataKey="dauTV" stroke={PALETTE.tv} strokeWidth={2} dot={{ r: 3 }} name="📺 TV" />
              <Line type="monotone" dataKey="dauConnections" stroke={PALETTE.connections} strokeWidth={2} dot={{ r: 3 }} name="🧩 Connections" />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Players per puzzle — by game number */}
      <div className="analytics-card">
        <h2>Players per puzzle (by game #)</h2>
        <p className="analytics-subtitle" style={{ marginBottom: 12 }}>
          Grouped by puzzle number — no timezone overlap. Blue = loaded, green = solved, red = failed without solving.
        </p>
        <div style={{ width: "100%", height: 260 }}>
          <ResponsiveContainer>
            <LineChart
              data={(analyticsFull.puzzles || []).slice(-20).map(p => ({
                label: `#${p.gameNumber}`,
                loaded: p.playersLoaded,
                solved: p.playersSolved,
                failed: p.playersFailed,
              }))}
            >
              <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
              <XAxis dataKey="label" />
              <YAxis allowDecimals={false} />
              <Tooltip />
              <Legend />
              <Line type="monotone" dataKey="loaded" stroke={PALETTE.status.info} strokeWidth={2} dot={{ r: 3 }} name="Loaded" />
              <Line type="monotone" dataKey="solved" stroke={PALETTE.status.good} strokeWidth={2} dot={{ r: 3 }} name="Solved" />
              <Line type="monotone" dataKey="failed" stroke={PALETTE.status.critical} strokeWidth={2} dot={{ r: 3 }} name="Failed" />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Players per TV puzzle — by game number */}
      <div className="analytics-card">
        <h2>📺 TV Players per puzzle (by game #)</h2>
        <p className="analytics-subtitle" style={{ marginBottom: 12 }}>
          TV show puzzles only. Blue = loaded, green = solved, red = failed.
        </p>
        <div style={{ width: "100%", height: 260 }}>
          <ResponsiveContainer>
            <LineChart
              data={(analyticsFull.tvPuzzles || []).slice(-20).map(p => ({
                label: `#${p.gameNumber}`,
                loaded: p.playersLoaded,
                solved: p.playersSolved,
                failed: p.playersFailed,
              }))}
            >
              <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
              <XAxis dataKey="label" />
              <YAxis allowDecimals={false} />
              <Tooltip />
              <Legend />
              <Line type="monotone" dataKey="loaded" stroke={PALETTE.status.info} strokeWidth={2} dot={{ r: 3 }} name="Loaded" />
              <Line type="monotone" dataKey="solved" stroke={PALETTE.status.good} strokeWidth={2} dot={{ r: 3 }} name="Solved" />
              <Line type="monotone" dataKey="failed" stroke={PALETTE.status.critical} strokeWidth={2} dot={{ r: 3 }} name="Failed" />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Players per Connections puzzle — by game number */}
      <div className="analytics-card">
        <h2>🧩 Connections players per puzzle (by game #)</h2>
        <p className="analytics-subtitle" style={{ marginBottom: 12 }}>
          Connections puzzles only — has its own game-number sequence, separate from movies/TV.
        </p>
        <div style={{ width: "100%", height: 260 }}>
          <ResponsiveContainer>
            <LineChart
              data={(analyticsFull.connectionsPuzzles || []).slice(-20).map(p => ({
                label: `#${p.gameNumber}`,
                loaded: p.playersLoaded,
                solved: p.playersSolved,
                failed: p.playersFailed,
              }))}
            >
              <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
              <XAxis dataKey="label" />
              <YAxis allowDecimals={false} />
              <Tooltip />
              <Legend />
              <Line type="monotone" dataKey="loaded" stroke={PALETTE.status.info} strokeWidth={2} dot={{ r: 3 }} name="Loaded" />
              <Line type="monotone" dataKey="solved" stroke={PALETTE.status.good} strokeWidth={2} dot={{ r: 3 }} name="Solved" />
              <Line type="monotone" dataKey="failed" stroke={PALETTE.status.critical} strokeWidth={2} dot={{ r: 3 }} name="Failed" />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Win rate per puzzle */}
      <div className="analytics-card">
        <h2>🎯 Win rate per puzzle (movie)</h2>
        <p className="analytics-subtitle" style={{ marginBottom: 12 }}>
          % of players who solved each puzzle. Lower = harder.
        </p>
        <div style={{ width: "100%", height: 260 }}>
          <ResponsiveContainer>
            <LineChart
              data={(analyticsFull.puzzles || []).slice(-30).map(p => ({
                label: `#${p.gameNumber}`,
                winRate: p.winRate != null ? Math.round(p.winRate * 100) : null,
              })).filter(p => p.winRate != null)}
            >
              <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
              <XAxis dataKey="label" />
              <YAxis allowDecimals={false} domain={[0, 100]} tickFormatter={v => `${v}%`} />
              <Tooltip formatter={(val) => [`${val}%`, "Win rate"]} />
              <ReferenceLine y={50} stroke={PALETTE.ink.secondary} strokeDasharray="4 4" opacity={0.6} label={{ value: "50%", fill: PALETTE.ink.secondary, fontSize: 11 }} />
              <Line type="monotone" dataKey="winRate" stroke={PALETTE.status.good} strokeWidth={2} dot={{ r: 3 }} name="Win rate" />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Player choropleth */}
      <div className="analytics-card">
        <h2>Player locations</h2>
        <p className="analytics-subtitle" style={{ marginBottom: 12 }}>
          {playerLocations.playerCount} players across {playerLocations.countries} countries
        </p>
        <PlayerChoropleth countryCounts={playerLocations.countryCounts} />
        <div style={{ marginTop: 12, display: "flex", flexWrap: "wrap", gap: "8px" }}>
          {playerLocations.topCountries.map(([country, count]) => (
            <span key={country} style={{
              background: "rgba(99,102,241,0.15)",
              border: "1px solid rgba(99,102,241,0.3)",
              borderRadius: "999px",
              padding: "3px 10px",
              fontSize: "0.75rem",
              fontFamily: "monospace",
            }}>
              {country} · {count}
            </span>
          ))}
        </div>
      </div>

      {/* Alerts with severity and dismissal */}
      <div className="analytics-card analytics-card-wide">
        <h2>Alerts</h2>
        {advFull.alerts.length === 0 ? (
          <p className="analytics-subtitle">No active alerts.</p>
        ) : (
          <ul className="analytics-list">
            {advFull.alerts.map((a, i) => {
              const fp = alertFingerprint(a);
              if (dismissed.has(fp)) return null;
              const severityColor = a.severity === "high" ? PALETTE.status.critical
                : a.severity === "medium" ? PALETTE.status.warning
                : PALETTE.status.good;
              return (
                <li key={i} style={{ display: "block" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
                    <span>
                      <strong style={{ color: severityColor }}>
                        {a.severity.toUpperCase()}
                      </strong>{" "}
                      {a.kind}
                    </span>
                    <span>{a.message}</span>
                  </div>
                  {Array.isArray(a.actions) && a.actions.length > 0 && (
                    <div className="analytics-subtitle" style={{ marginTop: 4 }}>
                      How to fix:
                      <ul style={{ marginTop: 4 }}>
                        {a.actions.map((act, idx) => (
                          <li key={idx} style={{ listStyle: "disc", marginLeft: 18 }}>{act}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  <div style={{ marginTop: 6 }}>
                    <button
                      className="analytics-button subtle"
                      onClick={() => dismissAlert(fp)}
                      title="Dismiss this alert"
                    >
                      Dismiss
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        <div style={{ marginTop: 6 }}>
          <button className="analytics-button subtle" onClick={restoreDismissals}>
            Show all dismissed alerts
          </button>
        </div>
      </div>

      {/* Day summary */}
      <div className="analytics-card">
        <h2>{dayView === "today" ? "Today" : "Yesterday"} summary ({localTz})</h2>
        <ul className="analytics-list">
          <li><span>Unique players</span><span>{analyticsDay.totalPlayers}</span></li>
          <li>
            <span>Solvers</span>
            <span>{(analyticsDay.puzzles || []).reduce((s, p) => s + (p.playersSolved || 0), 0)}</span>
          </li>
          <li>
            <span>Shares</span>
            <span>{(analyticsDay.puzzles || []).reduce((s, p) => s + (p.shares || 0), 0)}</span>
          </li>
          <li><span>Puzzles touched</span><span>{(analyticsDay.puzzles || []).length}</span></li>
        </ul>
      </div>
        </>
        )}
    </div>
  );
  
}