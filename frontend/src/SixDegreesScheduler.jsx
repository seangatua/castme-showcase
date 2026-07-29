// SixDegreesScheduler.jsx — the "build a new puzzle with new actors"
// admin control. Generation is a real bidirectional BFS search (~30-90s+
// on a cold cache, same cost as the CLI seeder script), so this always
// shows a running elapsed-time counter rather than a plain spinner --
// a bare spinner with no feedback for over a minute reads as broken.
import { useEffect, useRef, useState } from "react";

// Falls back to the real production URL, matching api.js's ADMIN_API_BASE/
// API_BASE convention and every other admin scheduler component
// (TVScheduler.jsx, AnalyticsDashboard.jsx both hardcode the prod URL
// directly). A localhost fallback here meant the deployed admin dashboard
// silently pointed this button at nobody's server -- VITE_API_BASE is
// only ever set in a gitignored .env.local for local device testing, so
// it's genuinely unset in the production build, where this always fell
// through to the (dev-only-meaningful) localhost default.
const ADMIN_API_BASE = import.meta.env.VITE_API_BASE || "https://casted.onrender.com";

// Get local YYYY-MM-DD instead of UTC to prevent evening timezone bugs
function getLocalYYYYMMDD() {
  const d = new Date();
  return d.getFullYear() + "-" + 
    String(d.getMonth() + 1).padStart(2, "0") + "-" + 
    String(d.getDate()).padStart(2, "0");
}
const today = getLocalYYYYMMDD();

// Read-only list of every generated puzzle (past and any already-seeded
// future ones) so the admin can see who's paired with who, ordered by date
// ascending -- past puzzles first, upcoming ones at the bottom. Refetches
// whenever `refreshSignal` changes (bumped after a successful generate/
// reroll) so a just-replaced puzzle's new pair shows up without a manual
// page reload.
function SixDegreesPuzzleList({ adminKey, refreshSignal }) {
  const [puzzles, setPuzzles] = useState([]);
  const [loading, setLoading] = useState(false);
  const [listError, setListError] = useState(null);

  useEffect(() => {
    if (!adminKey) return;
    setLoading(true);
    setListError(null);
    fetch(`${ADMIN_API_BASE}/api/admin/six-degrees/puzzles`, {
      headers: { "x-admin-key": adminKey },
    })
      .then((r) => r.json())
      .then((d) => {
        if (d.error) throw new Error(d.error);
        setPuzzles(d.puzzles || []);
      })
      .catch((e) => setListError(e.message || "Failed to load puzzles"))
      .finally(() => setLoading(false));
  }, [adminKey, refreshSignal]);

  const s = {
    table: { width: "100%", borderCollapse: "collapse", fontFamily: "monospace", fontSize: "0.82rem" },
    th: { textAlign: "left", padding: "6px 10px", borderBottom: "1px solid #1f2937", color: "#6b7280", fontWeight: "400" },
    td: { padding: "7px 10px" },
    row: (isToday) => ({
      background: isToday ? "rgba(250,204,21,0.05)" : "transparent",
      borderBottom: "1px solid #0f172a",
    }),
    badge: (isToday, isPast) => ({
      display: "inline-block", padding: "1px 7px", borderRadius: "999px", fontSize: "0.7rem", fontWeight: "600",
      background: isToday ? "rgba(250,204,21,0.15)" : isPast ? "rgba(100,100,100,0.15)" : "rgba(99,102,241,0.15)",
      color: isToday ? "#fbbf24" : isPast ? "#6b7280" : "#818cf8",
    }),
  };

  return (
    <div className="analytics-card" style={{ marginTop: 16 }}>
      <h2 style={{ marginBottom: 16 }}>🗓️ Six Degrees Pairs</h2>
      {loading && <p style={{ color: "#6b7280" }}>Loading…</p>}
      {listError && <p style={{ color: "#f87171" }}>⚠ {listError}</p>}
      {!loading && !listError && (
        <>
          <p style={{ color: "#6b7280", marginBottom: 10 }}>{puzzles.length} puzzles, oldest first</p>
          <table style={s.table}>
            <thead>
              <tr>
                <th style={s.th}>#</th>
                <th style={s.th}>Date</th>
                <th style={s.th}></th>
                <th style={s.th}>Start</th>
                <th style={s.th}>End</th>
                <th style={s.th}>Degrees</th>
              </tr>
            </thead>
            <tbody>
              {puzzles.map((p) => {
                const isToday = p.date === today;
                const isPast = p.date && p.date < today;
                return (
                  <tr key={p.gameNumber} style={s.row(isToday)}>
                    <td style={s.td}>{p.gameNumber}</td>
                    <td style={s.td}>{p.date}</td>
                    <td style={s.td}>
                      <span style={s.badge(isToday, isPast)}>
                        {isToday ? "today" : isPast ? "past" : "upcoming"}
                      </span>
                    </td>
                    <td style={s.td}>{p.startActor}</td>
                    <td style={s.td}>{p.endActor}</td>
                    <td style={s.td}>{p.shortestDegrees ?? "—"}</td>
                  </tr>
                );
              })}
              {puzzles.length === 0 && (
                <tr>
                  <td style={s.td} colSpan={6}>No puzzles generated yet.</td>
                </tr>
              )}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}

export default function SixDegreesScheduler({ adminKey }) {
  const [date, setDate] = useState(today);
  const [generating, setGenerating] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [refreshSignal, setRefreshSignal] = useState(0);
  const timerRef = useRef(null);

  useEffect(() => {
    return () => clearInterval(timerRef.current);
  }, []);

  async function handleGenerate() {
    setGenerating(true);
    setError(null);
    setResult(null);
    setElapsedSec(0);
    timerRef.current = setInterval(() => setElapsedSec((s) => s + 1), 1000);
    try {
      const res = await fetch(`${ADMIN_API_BASE}/api/admin/six-degrees/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-admin-key": adminKey },
        // Always reroll -- this button's whole purpose is "give me new
        // actors," whether or not a puzzle already exists for the date.
        body: JSON.stringify({ date, replace: true }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `Failed (${res.status})`);
      setResult(data);
      setRefreshSignal((n) => n + 1);
    } catch (e) {
      setError(e.message || "Generation failed");
    } finally {
      clearInterval(timerRef.current);
      setGenerating(false);
    }
  }

  const s = {
    wrap: { fontFamily: "monospace", fontSize: "0.82rem" },
    row: { display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap", marginBottom: "14px" },
    input: {
      padding: "6px 10px", borderRadius: "8px", border: "1px solid #374151",
      background: "#0d0f15", color: "#e5e7eb", fontFamily: "monospace", fontSize: "0.82rem",
    },
    btn: {
      padding: "8px 18px", borderRadius: "8px", border: "none",
      background: generating ? "#1f2937" : "#4f46e5",
      color: generating ? "#6b7280" : "#fff",
      cursor: generating ? "default" : "pointer",
      fontWeight: "600", fontSize: "0.82rem",
    },
  };

  return (
    <>
    <div className="analytics-card" style={{ marginTop: 0 }}>
      <h2 style={{ marginBottom: 16 }}>🎯 Six Degrees Puzzle Generator</h2>
      <div style={s.wrap}>
        <div style={s.row}>
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            disabled={generating}
            style={s.input}
          />
          <button onClick={handleGenerate} disabled={generating} style={s.btn}>
            {generating ? `Searching… ${elapsedSec}s` : "Generate / reroll new actors"}
          </button>
        </div>

        <div style={{ color: "#6b7280", marginBottom: 12 }}>
          Runs a real bidirectional BFS over live TMDB data — typically 15-90s. If a puzzle already
          exists for this date, it's replaced in place (same game number, new actors) rather than skipped.
        </div>

        {generating && (
          <div style={{ color: "#9ca3af" }}>
            Picking a fresh actor pair and resolving the shortest path… this can take a while on a cold cache.
          </div>
        )}

        {error && (
          <div style={{ color: "#f87171", padding: "10px 0" }}>⚠ {error}</div>
        )}

        {result && (
          <div style={{ color: "#4ade80", padding: "10px 0" }}>
            {result.replaced ? "Replaced" : "Created"} #{result.gameNumber} for {result.dateStr}:{" "}
            <strong>{result.startActor}</strong> → <strong>{result.endActor}</strong> ({result.degrees} degrees
            {result.obviousDegrees != null ? `, obvious path: ${result.obviousDegrees} degrees` : ", no obvious path found"})
          </div>
        )}
      </div>
    </div>

    <SixDegreesPuzzleList adminKey={adminKey} refreshSignal={refreshSignal} />
    </>
  );
}
