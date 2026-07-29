// TrafficSources.jsx — where visitors actually came from (utm_source, or
// referring domain, or direct), pulled from the acquisition data captured
// on every "loaded" event since that feature shipped. Traffic from before
// that ships with no acquisition field at all and shows up separately as
// "pre-tracking" rather than being silently miscounted as direct.
import { useEffect, useState } from "react";

const ADMIN_API_BASE = import.meta.env.VITE_API_BASE || "http://localhost:3001";

const DAY_OPTIONS = [1, 3, 7, 14, 30];

export default function TrafficSources({ adminKey }) {
  const [days, setDays] = useState(7);
  const [rows, setRows] = useState([]);
  const [totalVisitors, setTotalVisitors] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!adminKey) return;
    setLoading(true);
    setError(null);
    fetch(`${ADMIN_API_BASE}/api/admin/traffic-sources?days=${days}`, {
      headers: { "x-admin-key": adminKey },
    })
      .then((r) => r.json())
      .then((d) => {
        if (d.error) throw new Error(d.error);
        setRows(d.rows || []);
        setTotalVisitors(d.totalVisitors || 0);
      })
      .catch((e) => setError(e.message || "Failed to load traffic sources"))
      .finally(() => setLoading(false));
  }, [adminKey, days]);

  const maxVisitors = Math.max(1, ...rows.map((r) => r.visitors));

  const s = {
    wrap: { fontFamily: "monospace", fontSize: "0.82rem" },
    row: { display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap", marginBottom: "14px" },
    dayBtn: (active) => ({
      padding: "6px 14px", borderRadius: "999px", border: "1px solid #374151",
      background: active ? "#4f46e5" : "transparent", color: active ? "#fff" : "#9ca3af",
      cursor: "pointer", fontSize: "0.78rem",
    }),
    table: { width: "100%", borderCollapse: "collapse" },
    th: { textAlign: "left", padding: "6px 10px", borderBottom: "1px solid #1f2937", color: "#6b7280", fontWeight: "400" },
    td: { padding: "8px 10px" },
    barTrack: { background: "#1f2937", borderRadius: "4px", height: "8px", width: "100%", overflow: "hidden" },
    barFill: (pct) => ({ background: "#6366f1", height: "100%", width: `${pct}%` }),
  };

  return (
    <div className="analytics-card" style={{ marginTop: 0 }}>
      <h2 style={{ marginBottom: 16 }}>🔗 Traffic Sources</h2>
      <div style={s.wrap}>
        <div style={s.row}>
          {DAY_OPTIONS.map((d) => (
            <button key={d} style={s.dayBtn(days === d)} onClick={() => setDays(d)}>
              Last {d}d
            </button>
          ))}
        </div>

        {loading && <p style={{ color: "#6b7280" }}>Loading…</p>}
        {error && <p style={{ color: "#f87171" }}>⚠ {error}</p>}

        {!loading && !error && (
          <>
            <p style={{ color: "#6b7280", marginBottom: 10 }}>
              {totalVisitors} unique visitor{totalVisitors === 1 ? "" : "s"} in the last {days} day{days === 1 ? "" : "s"}
            </p>
            <table style={s.table}>
              <thead>
                <tr>
                  <th style={s.th}>Source</th>
                  <th style={s.th}>Visitors</th>
                  <th style={s.th}></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.source}>
                    <td style={s.td}>{r.source}</td>
                    <td style={s.td}>{r.visitors}</td>
                    <td style={s.td}>
                      <div style={s.barTrack}>
                        <div style={s.barFill((r.visitors / maxVisitors) * 100)} />
                      </div>
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr>
                    <td style={s.td} colSpan={3}>No visitors in this window.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </>
        )}
      </div>
    </div>
  );
}
