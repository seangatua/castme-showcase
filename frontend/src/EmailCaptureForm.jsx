import { useState } from "react";
import { subscribeEmail } from "./api";

export default function EmailCaptureForm({ onSuccess, onDismiss }) {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    const trimmed = email.trim();
    if (!trimmed || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setError("Enter a valid email.");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const ok = await subscribeEmail({
        email: trimmed,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      });
      if (ok) {
        setDone(true);
        onSuccess();
      } else {
        setError("Something went wrong. Try again.");
      }
    } catch {
      setError("Something went wrong. Try again.");
    } finally {
      setLoading(false);
    }
  }

  if (done) {
      return (
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "12px", padding: "8px 0" }}>
          <div style={{ fontSize: "2.5rem" }}>✅</div>
          <div style={{ color: "#4ade80", fontWeight: "700", fontSize: "1.1rem" }}>You're in!</div>
          <div style={{ fontSize: "0.82rem", opacity: 0.6, lineHeight: 1.5 }}>
            Check your inbox — we'll remind you every day at 9am.
          </div>
        </div>
      );
    }

  return (
    <div style={{ width: "100%", display: "flex", flexDirection: "column", gap: "10px" }}>
      <input
        type="email"
        value={email}
        onChange={e => setEmail(e.target.value)}
        placeholder="your@email.com"
        style={{
          width: "100%", padding: "12px 16px", borderRadius: "12px",
          border: "1.5px solid rgba(99,102,241,0.4)", background: "#020617",
          color: "#e5e7eb", fontSize: "1rem", boxSizing: "border-box",
        }}
      />
      {error && <div style={{ color: "#f97373", fontSize: "0.8rem" }}>{error}</div>}
      <button
        onClick={handleSubmit}
        disabled={loading}
        style={{
          width: "100%", padding: "14px", background: "#6366f1", color: "#fff",
          border: "none", borderRadius: "12px", fontWeight: "700",
          fontSize: "1rem", cursor: loading ? "default" : "pointer", opacity: loading ? 0.7 : 1,
        }}
      >
        {loading ? "Subscribing…" : "📧 Remind me daily"}
      </button>
      <button
        onClick={onDismiss}
        style={{
          background: "none", border: "none", color: "inherit",
          opacity: 0.4, fontSize: "0.8rem", cursor: "pointer", padding: "4px",
        }}
      >
        No thanks
      </button>
    </div>
  );
}
