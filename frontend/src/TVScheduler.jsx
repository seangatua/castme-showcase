// TVScheduler.jsx
import { useEffect, useState } from "react";

const ADMIN_API_BASE = "https://casted.onrender.com";
const today = new Date().toISOString().slice(0, 10);

export default function TVScheduler({ adminKey }) {
  const [puzzles, setPuzzles] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [selected, setSelected] = useState([]); // up to 2 game numbers
  const [swapping, setSwapping] = useState(false);
  const [swapMsg, setSwapMsg] = useState(null);
  const [filter, setFilter] = useState("upcoming"); // "upcoming" | "past" | "all"

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${ADMIN_API_BASE}/api/admin/tv/puzzles`, {
        headers: { "x-admin-key": adminKey },
      });
      if (!res.ok) throw new Error(`${res.status}`);
      const { puzzles: data } = await res.json();
      setPuzzles(data || []);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, []);

  async function handleSwap() {
    if (selected.length !== 2) return;
    setSwapping(true);
    setSwapMsg(null);
    try {
      const res = await fetch(`${ADMIN_API_BASE}/api/admin/tv/puzzles/swap`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-admin-key": adminKey,
        },
        body: JSON.stringify({ a: selected[0], b: selected[1] }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Swap failed");
      setSwapMsg({ ok: true, text: `Swapped #${selected[0]} ↔ #${selected[1]}` });
      setSelected([]);
      load();
    } catch (e) {
      setSwapMsg({ ok: false, text: e.message });
    } finally {
      setSwapping(false);
    }
  }

  function toggleSelect(gameNumber) {
    setSelected((prev) => {
      if (prev.includes(gameNumber)) return prev.filter((n) => n !== gameNumber);
      if (prev.length >= 2) return [prev[1], gameNumber]; // replace oldest
      return [...prev, gameNumber];
    });
    setSwapMsg(null);
  }

  const filtered = puzzles.filter((p) => {
    if (filter === "upcoming") return p.date >= today;
    if (filter === "past") return p.date < today;
    return true;
  });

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
      cursor: p.date >= today ? "pointer" : "default",
      borderBottom: "1px solid #0f172a",
    }),
    td: { padding: "7px 10px" },
    badge: (type) => ({
      display: "inline-block",
      padding: "1px 7px",
      borderRadius: "999px",
      fontSize: "0.7rem",
      fontWeight: "600",
      background: type === "today" ? "rgba(250,204,21,0.15)" : type === "past" ? "rgba(100,100,100,0.15)" : "rgba(99,102,241,0.15)",
      color: type === "today" ? "#fbbf24" : type === "past" ? "#6b7280" : "#818cf8",
    }),
    selDot: { display: "inline-block", width: "10px", height: "10px", borderRadius: "50%", background: "#6366f1", marginRight: "6px" },
  };

  return (
    <div style={s.wrap}>
      <div style={s.toolbar}>
        {["upcoming", "past", "all"].map((f) => (
          <button key={f} style={s.filterBtn(filter === f)} onClick={() => setFilter(f)}>
            {f.charAt(0).toUpperCase() + f.slice(1)}
          </button>
        ))}
        <span style={{ flex: 1 }} />
        {selected.length > 0 && (
          <span style={{ color: "#818cf8", fontSize: "0.78rem" }}>
            {selected.map((n) => `#${n}`).join(" + ")} selected
          </span>
        )}
        <button style={s.swapBtn} onClick={handleSwap} disabled={selected.length !== 2 || swapping}>
          {swapping ? "Swapping…" : "Swap dates"}
        </button>
        {selected.length > 0 && (
          <button
            style={{ ...s.filterBtn(false), borderColor: "transparent", color: "#f87171" }}
            onClick={() => { setSelected([]); setSwapMsg(null); }}
          >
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
      {error && <p style={{ color: "#f87171" }}>Error: {error}</p>}

      {!loading && !error && (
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
                <th style={s.th}>Show</th>
                <th style={s.th}>Year</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((p) => {
                const isPast = p.date < today;
                const isToday = p.date === today;
                const isSelected = selected.includes(p.gameNumber);
                return (
                  <tr
                    key={p.gameNumber}
                    style={s.row(p)}
                    onClick={() => { if (!isPast) toggleSelect(p.gameNumber); }}
                  >
                    <td style={s.td}>
                      {isSelected ? <span style={s.selDot} /> : null}
                    </td>
                    <td style={{ ...s.td, color: "#9ca3af" }}>{p.gameNumber}</td>
                    <td style={s.td}>
                      {p.date}{" "}
                      {isToday && <span style={s.badge("today")}>today</span>}
                      {isPast && !isToday && <span style={s.badge("past")}>past</span>}
                    </td>
                    <td style={{ ...s.td, color: isPast ? "#6b7280" : "#e5e7eb" }}>
                      {p.title || <span style={{ color: "#374151" }}>—</span>}
                    </td>
                    <td style={{ ...s.td, color: "#6b7280" }}>{p.year || "—"}</td>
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