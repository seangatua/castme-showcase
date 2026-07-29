// FeedbackModeration.jsx — moderation queue for the in-house feedback
// board (routes/feedback.js + routes/admin.js's /api/admin/feedback
// endpoints). Every public suggestion lands as status='pending' and is
// invisible to the public board until approved here -- this is where
// profanity/clarity gets vetted before anything goes live.
import { useEffect, useState } from "react";

const ADMIN_API_BASE = import.meta.env.VITE_API_BASE || "http://localhost:3001";

const STATUSES = ["pending", "approved", "rejected"];

export default function FeedbackModeration({ adminKey }) {
  const [status, setStatus] = useState("pending");
  const [suggestions, setSuggestions] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [actingId, setActingId] = useState(null);

  function load() {
    if (!adminKey) return;
    setLoading(true);
    setError(null);
    fetch(`${ADMIN_API_BASE}/api/admin/feedback?status=${status}`, {
      headers: { "x-admin-key": adminKey },
    })
      .then((r) => r.json())
      .then((d) => {
        if (d.error) throw new Error(d.error);
        setSuggestions(d.suggestions || []);
      })
      .catch((e) => setError(e.message || "Failed to load feedback"))
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adminKey, status]);

  async function act(id, action) {
    setActingId(id);
    try {
      const method = action === "delete" ? "DELETE" : "POST";
      const path = action === "delete" ? `/api/admin/feedback/${id}` : `/api/admin/feedback/${id}/${action}`;
      const res = await fetch(`${ADMIN_API_BASE}${path}`, {
        method,
        headers: { "x-admin-key": adminKey },
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Action failed");
      setSuggestions((prev) => prev.filter((s) => s.id !== id));
    } catch (e) {
      setError(e.message || "Action failed");
    } finally {
      setActingId(null);
    }
  }

  const s = {
    wrap: { fontFamily: "monospace", fontSize: "0.82rem" },
    tabs: { display: "flex", gap: "8px", marginBottom: "14px" },
    tabBtn: (active) => ({
      padding: "6px 14px", borderRadius: "999px", border: "1px solid #374151",
      background: active ? "#4f46e5" : "transparent", color: active ? "#fff" : "#9ca3af",
      cursor: "pointer", fontSize: "0.78rem", textTransform: "capitalize",
    }),
    item: {
      display: "flex", justifyContent: "space-between", alignItems: "flex-start",
      gap: "12px", padding: "10px 12px", borderRadius: "8px",
      background: "#111827", border: "1px solid #1f2937", marginBottom: "8px",
    },
    text: { margin: 0, whiteSpace: "pre-wrap", wordBreak: "break-word", flex: 1 },
    meta: { color: "#6b7280", fontSize: "0.72rem", marginTop: "4px" },
    actions: { display: "flex", gap: "6px", flexShrink: 0 },
    actionBtn: (color) => ({
      padding: "5px 10px", borderRadius: "6px", border: `1px solid ${color}`,
      background: "transparent", color, cursor: "pointer", fontSize: "0.72rem", fontWeight: "700",
    }),
  };

  return (
    <div style={s.wrap}>
      <div style={s.tabs}>
        {STATUSES.map((st) => (
          <button key={st} style={s.tabBtn(status === st)} onClick={() => setStatus(st)}>
            {st}
          </button>
        ))}
      </div>

      {loading && <p style={{ color: "#6b7280" }}>Loading…</p>}
      {error && <p style={{ color: "#f87171" }}>{error}</p>}
      {!loading && suggestions.length === 0 && (
        <p style={{ color: "#6b7280" }}>Nothing {status}.</p>
      )}

      {suggestions.map((sug) => (
        <div key={sug.id} style={s.item}>
          <div style={{ flex: 1 }}>
            <p style={s.text}>{sug.text}</p>
            <div style={s.meta}>{new Date(sug.created_at).toLocaleString()}</div>
          </div>
          <div style={s.actions}>
            {status === "pending" && (
              <>
                <button
                  style={s.actionBtn("#4ade80")}
                  disabled={actingId === sug.id}
                  onClick={() => act(sug.id, "approve")}
                >
                  Approve
                </button>
                <button
                  style={s.actionBtn("#f87171")}
                  disabled={actingId === sug.id}
                  onClick={() => act(sug.id, "reject")}
                >
                  Reject
                </button>
              </>
            )}
            {status === "approved" && (
              <button
                style={s.actionBtn("#f87171")}
                disabled={actingId === sug.id}
                onClick={() => act(sug.id, "delete")}
              >
                Pull
              </button>
            )}
            {status === "rejected" && (
              <button
                style={s.actionBtn("#4ade80")}
                disabled={actingId === sug.id}
                onClick={() => act(sug.id, "approve")}
              >
                Approve anyway
              </button>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
