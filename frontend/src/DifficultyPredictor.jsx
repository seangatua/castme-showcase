// DifficultyPredictor.jsx
import { useEffect, useMemo, useState } from "react";

const ADMIN_API_BASE = "https://casted.onrender.com";
const TODAY = new Date().toISOString().slice(0, 10);

function getDifficultyScore(winRate, avgAttempts, firstGuessRate) {
  // 0 = easiest, 100 = hardest
  const wrScore = (1 - winRate) * 45;
  const attScore = avgAttempts != null ? (avgAttempts / 6) * 35 : 17.5;
  const fgScore = (1 - firstGuessRate) * 20;
  return wrScore + attScore + fgScore;
}

// Cutoffs are tertiles of the real historical score distribution (computed
// in the component below), not fixed numbers — a hardcoded 35/58 split put
// 50% of real puzzles in "Hard" and only 10% in "Easy" because the score
// formula's attempt/first-guess terms cluster in the high 30s-50s even for
// puzzles with 90%+ win rates. Tertiles keep the three tags roughly balanced
// as the underlying score distribution drifts.
function getTag(score, thresholds) {
  if (score < thresholds.easyMax) return { label: "Easy", color: "#22c55e", bg: "rgba(34,197,94,0.12)" };
  if (score < thresholds.mediumMax) return { label: "Medium", color: "#f59e0b", bg: "rgba(245,158,11,0.12)" };
  return { label: "Hard", color: "#ef4444", bg: "rgba(239,68,68,0.12)" };
}

const DEFAULT_THRESHOLDS = { easyMax: 35, mediumMax: 58 };

function computeTertileThresholds(scores) {
  if (!scores.length) return DEFAULT_THRESHOLDS;
  const sorted = [...scores].sort((a, b) => a - b);
  const at = (p) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
  return { easyMax: at(0.33), mediumMax: at(0.66) };
}

// Predicts difficulty from two signals, blended via multiple linear
// regression fit against real historical scores: cast_popularity (the
// puzzle's own revealed actors' star power) and popularity_score (the
// movie/show's own TMDB trending score). A movie can trend low while its
// cast is extremely recognizable (Ocean's Eleven: Clooney/Pitt/Damon) — the
// game is guess-from-actor-photos, so cast fame matters, but backtesting
// showed cast popularity ALONE fits real outcomes worse (R² ~0.18) than
// movie popularity alone (~0.24); the blend fits best (~0.28), so this
// combines rather than replaces the signal.
function predictDifficulty(castPop, moviePop, model) {
  if (castPop == null && moviePop == null) return null;
  const lx1 = castPop != null ? Math.log(castPop + 1) : model.castMeanLog;
  const lx2 = moviePop != null ? Math.log(moviePop + 1) : model.movieMeanLog;
  return Math.max(0, Math.min(100, model.intercept + model.castCoef * lx1 + model.moviePopCoef * lx2));
}

// Multiple linear regression (2 predictors + intercept) via normal
// equations / Cramer's rule — small closed-form solve, no library needed
// for a 3x3 system.
function fitDifficultyModel(rows) {
  const n = rows.length;
  if (n < 3) return { intercept: 60, castCoef: 0, moviePopCoef: -5, castMeanLog: 0, movieMeanLog: 0 };

  let sx1 = 0, sx2 = 0, sy = 0, sx1x1 = 0, sx2x2 = 0, sx1x2 = 0, sx1y = 0, sx2y = 0;
  for (const r of rows) {
    const { lx1, lx2, score } = r;
    sx1 += lx1; sx2 += lx2; sy += score;
    sx1x1 += lx1 * lx1; sx2x2 += lx2 * lx2; sx1x2 += lx1 * lx2;
    sx1y += lx1 * score; sx2y += lx2 * score;
  }
  const A = [[n, sx1, sx2], [sx1, sx1x1, sx1x2], [sx2, sx1x2, sx2x2]];
  const B = [sy, sx1y, sx2y];
  const det3 = (m) =>
    m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) -
    m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) +
    m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const replaceCol = (m, col, vec) => m.map((row, i) => row.map((v, j) => (j === col ? vec[i] : v)));
  const D = det3(A);
  if (!D) return { intercept: 60, castCoef: 0, moviePopCoef: -5, castMeanLog: sx1 / n, movieMeanLog: sx2 / n };

  return {
    intercept: det3(replaceCol(A, 0, B)) / D,
    castCoef: det3(replaceCol(A, 1, B)) / D,
    moviePopCoef: det3(replaceCol(A, 2, B)) / D,
    castMeanLog: sx1 / n,
    movieMeanLog: sx2 / n,
  };
}

export default function DifficultyPredictor({ adminKey }) {
  const [showFuture, setShowFuture] = useState(14);
  const [gameType, setGameType] = useState("movie");
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState("");

  useEffect(() => {
    if (!adminKey) return;
    setLoading(true);
    setFetchError("");
    fetch(`${ADMIN_API_BASE}/api/admin/difficulty-data`, {
      headers: { "x-admin-key": adminKey },
    })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`Failed (${r.status})`))))
      .then((d) => setRows(d.rows || []))
      .catch((err) => setFetchError(err.message || "Failed to load difficulty data"))
      .finally(() => setLoading(false));
  }, [adminKey]);

  const allPuzzles = useMemo(
    () => rows.filter((r) => r.game_type === gameType),
    [rows, gameType]
  );

  const { historicalScored, model, thresholds, avgDifficulty } = useMemo(() => {
    // Score every puzzle we have enough real player data for
    const scored = allPuzzles
      .filter((g) => g.total_players >= 8) // ignore tiny samples
      .map((g) => {
        const winRate = g.wins / g.total_players;
        const firstGuessRate = g.first_guess_wins / g.total_players;
        const score = getDifficultyScore(winRate, g.avg_attempts_on_wins, firstGuessRate);
        return { ...g, winRate, firstGuessRate, score };
      });

    // Fit score ~ log(cast_popularity+1) + log(movie_popularity+1), for
    // puzzles with both signals present.
    const withBothSignals = scored
      .filter((g) => g.avg_cast_popularity != null && g.popularity_score != null)
      .map((g) => ({
        ...g,
        lx1: Math.log(g.avg_cast_popularity + 1),
        lx2: Math.log(g.popularity_score + 1),
      }));
    const model = fitDifficultyModel(withBothSignals);

    const avg = scored.length ? scored.reduce((s, g) => s + g.score, 0) / scored.length : 0;
    const thresholds = computeTertileThresholds(scored.map((g) => g.score));

    return { historicalScored: scored, model, thresholds, avgDifficulty: avg };
  }, [allPuzzles]);

  const puzzleRows = useMemo(() => {
    const historicalMap = {};
    historicalScored.forEach((g) => { historicalMap[g.game_number] = g; });

    return allPuzzles.map((p) => {
      const hist = historicalMap[p.game_number];
      const isPast = p.puzzle_date < TODAY;
      const isToday = p.puzzle_date === TODAY;
      const isFuture = p.puzzle_date > TODAY;

      if (hist) {
        // Real data
        const tag = getTag(hist.score, thresholds);
        return {
          ...p, isPast, isToday, isFuture,
          score: hist.score,
          tag,
          winRate: hist.winRate,
          players: hist.total_players,
          source: "actual",
          avgAttempts: hist.avg_attempts_on_wins,
          firstGuessRate: hist.firstGuessRate,
        };
      }

      // Predicted
      const predicted = predictDifficulty(p.avg_cast_popularity, p.popularity_score, model);
      const tag = predicted != null ? getTag(predicted, thresholds) : { label: "?", color: "#6b7280", bg: "transparent" };
      return {
        ...p, isPast, isToday, isFuture,
        score: predicted,
        tag,
        winRate: null,
        players: p.total_players || null,
        source: "predicted",
      };
    }).sort((a, b) => a.game_number - b.game_number);
  }, [allPuzzles, historicalScored, model, thresholds]);

  const todayRow = puzzleRows.find((p) => p.isToday);
  const upcomingRows = puzzleRows.filter((p) => p.isFuture).slice(0, showFuture);
  const recentRows = puzzleRows.filter((p) => p.isPast).slice(-14).reverse();

  const s = {
    card: { background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 12, padding: "12px 16px", marginBottom: 12 },
    tag: (t) => ({ display: "inline-block", padding: "2px 10px", borderRadius: 999, fontSize: "0.72rem", fontWeight: 700, background: t.bg, color: t.color, border: `1px solid ${t.color}33` }),
    source: { fontSize: "0.68rem", opacity: 0.4, marginLeft: 6 },
    row: { display: "flex", alignItems: "center", gap: 10, padding: "6px 0", borderBottom: "1px solid rgba(255,255,255,0.05)", fontSize: "0.82rem" },
    num: { color: "#6b7280", width: 36, flexShrink: 0 },
    title: { flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
    stat: { opacity: 0.55, fontSize: "0.75rem", width: 54, textAlign: "right", flexShrink: 0 },
  };

  const modelAccuracy = (() => {
    const withSignals = historicalScored.filter((g) => g.avg_cast_popularity != null || g.popularity_score != null);
    if (!withSignals.length) return null;
    const correct = withSignals.filter((g) => {
      const predicted = predictDifficulty(g.avg_cast_popularity, g.popularity_score, model);
      return getTag(predicted, thresholds).label === getTag(g.score, thresholds).label;
    }).length;
    return Math.round((correct / withSignals.length) * 100);
  })();

  if (loading) return <p style={{ color: "#6b7280", fontSize: "0.85rem" }}>Loading difficulty data…</p>;
  if (fetchError) return <p style={{ color: "#ef4444", fontSize: "0.85rem" }}>{fetchError}</p>;

  return (
    <div>
      <div style={{ display: "flex", gap: 6, marginBottom: 16 }}>
        {["movie", "tv"].map((t) => (
          <button key={t} onClick={() => setGameType(t)}
            style={{ padding: "4px 14px", borderRadius: 999, border: "1px solid #374151", background: gameType === t ? "#4f46e5" : "transparent", color: gameType === t ? "#fff" : "#9ca3af", fontSize: "0.78rem", fontWeight: 600, cursor: "pointer", textTransform: "capitalize" }}>
            {t === "tv" ? "TV Shows" : "Movies"}
          </button>
        ))}
      </div>

      {/* Model stats */}
      <div style={{ display: "flex", gap: 12, marginBottom: 16, flexWrap: "wrap" }}>
        <div style={s.card}>
          <div style={{ fontSize: "0.72rem", opacity: 0.5, marginBottom: 4 }}>Avg difficulty (historical)</div>
          <div style={{ fontSize: "1.1rem", fontWeight: 700 }}>{avgDifficulty.toFixed(1)}<span style={{ fontSize: "0.72rem", opacity: 0.4 }}>/100</span></div>
        </div>
        <div style={s.card}>
          <div style={{ fontSize: "0.72rem", opacity: 0.5, marginBottom: 4 }}>Model tag accuracy</div>
          <div style={{ fontSize: "1.1rem", fontWeight: 700 }}>{modelAccuracy ?? "—"}<span style={{ fontSize: "0.72rem", opacity: 0.4 }}>%</span></div>
        </div>
        <div style={s.card}>
          <div style={{ fontSize: "0.72rem", opacity: 0.5, marginBottom: 4 }}>Cast / movie pop → difficulty coefs</div>
          <div style={{ fontSize: "1.1rem", fontWeight: 700 }}>{model.castCoef.toFixed(1)} / {model.moviePopCoef.toFixed(1)}<span style={{ fontSize: "0.72rem", opacity: 0.4 }}> (neg = harder when low)</span></div>
        </div>
        <div style={s.card}>
          <div style={{ fontSize: "0.72rem", opacity: 0.5, marginBottom: 4 }}>Puzzles with real data</div>
          <div style={{ fontSize: "1.1rem", fontWeight: 700 }}>{historicalScored.length}<span style={{ fontSize: "0.72rem", opacity: 0.4 }}> / {allPuzzles.length}</span></div>
        </div>
      </div>

      {/* Today */}
      {todayRow && (
        <div style={{ marginBottom: 20 }}>
          <div style={{ fontSize: "0.72rem", opacity: 0.5, textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 8 }}>Today — #{todayRow.game_number}</div>
          <div style={{ ...s.card, border: `1px solid ${todayRow.tag.color}55`, padding: "16px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 8 }}>
              <span style={{ fontSize: "1rem", fontWeight: 700 }}>{todayRow.title} ({todayRow.year})</span>
              <span style={s.tag(todayRow.tag)}>{todayRow.tag.label}</span>
              <span style={s.source}>{todayRow.source === "actual" ? `${todayRow.players} players` : "predicted"}</span>
            </div>
            <div style={{ display: "flex", gap: 20, fontSize: "0.8rem", opacity: 0.65, flexWrap: "wrap" }}>
              {todayRow.winRate != null && <span>Win rate: <strong style={{ color: "#e5e7eb" }}>{(todayRow.winRate * 100).toFixed(0)}%</strong></span>}
              {todayRow.avgAttempts != null && <span>Avg guesses: <strong style={{ color: "#e5e7eb" }}>{Number(todayRow.avgAttempts).toFixed(1)}</strong></span>}
              {todayRow.score != null && <span>Score: <strong style={{ color: todayRow.tag.color }}>{todayRow.score.toFixed(0)}/100</strong></span>}
              {todayRow.popularity_score != null && <span>Movie popularity: <strong style={{ color: "#e5e7eb" }}>{Number(todayRow.popularity_score).toFixed(1)}</strong></span>}
              {todayRow.avg_cast_popularity != null && <span>Cast popularity: <strong style={{ color: "#e5e7eb" }}>{Number(todayRow.avg_cast_popularity).toFixed(1)}</strong></span>}
            </div>
          </div>
        </div>
      )}

      {/* Upcoming */}
      <div style={{ marginBottom: 20 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
          <div style={{ fontSize: "0.72rem", opacity: 0.5, textTransform: "uppercase", letterSpacing: "0.06em" }}>Upcoming — predicted</div>
          <div style={{ display: "flex", gap: 6 }}>
            {[7, 14, 30].map(n => (
              <button key={n} onClick={() => setShowFuture(n)}
                style={{ padding: "2px 10px", borderRadius: 999, border: "1px solid #374151", background: showFuture === n ? "#4f46e5" : "transparent", color: showFuture === n ? "#fff" : "#9ca3af", fontSize: "0.72rem", cursor: "pointer" }}>
                {n}d
              </button>
            ))}
          </div>
        </div>
        {upcomingRows.length === 0 && <p style={{ color: "#6b7280", fontSize: "0.8rem" }}>No upcoming puzzles found.</p>}
        {upcomingRows.map(p => (
          <div key={p.game_number} style={s.row}>
            <span style={s.num}>#{p.game_number}</span>
            <span style={s.title}>{p.title} <span style={{ opacity: 0.4 }}>({p.year})</span></span>
            <span style={{ ...s.stat, opacity: 1 }}>
              <span style={s.tag(p.tag)}>{p.tag.label}</span>
            </span>
            <span style={s.stat}>{p.score != null ? p.score.toFixed(0) : "—"}</span>
            <span style={s.stat} title="Movie popularity">{p.popularity_score != null ? Number(p.popularity_score).toFixed(1) : "—"}</span>
            <span style={s.stat} title="Cast popularity">{p.avg_cast_popularity != null ? Number(p.avg_cast_popularity).toFixed(1) : "—"}</span>
          </div>
        ))}
      </div>

      {/* Recent */}
      <div>
        <div style={{ fontSize: "0.72rem", opacity: 0.5, textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 8 }}>Recent — actual results</div>
        <div style={{ ...s.row, opacity: 0.4, fontSize: "0.7rem" }}>
          <span style={s.num}>#</span>
          <span style={s.title}>Title</span>
          <span style={s.stat}>Tag</span>
          <span style={s.stat}>Score</span>
          <span style={s.stat}>Win %</span>
        </div>
        {recentRows.length === 0 && <p style={{ color: "#6b7280", fontSize: "0.8rem" }}>No recent puzzles with enough plays yet.</p>}
        {recentRows.map(p => (
          <div key={p.game_number} style={s.row}>
            <span style={s.num}>#{p.game_number}</span>
            <span style={s.title}>{p.title}</span>
            <span style={{ ...s.stat, opacity: 1 }}>
              <span style={s.tag(p.tag)}>{p.tag.label}</span>
            </span>
            <span style={s.stat}>{p.score != null ? p.score.toFixed(0) : "—"}</span>
            <span style={s.stat}>{p.winRate != null ? `${(p.winRate * 100).toFixed(0)}%` : "—"}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
