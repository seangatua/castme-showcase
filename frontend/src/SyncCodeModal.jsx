import { useState } from "react";
import { API_BASE } from "./api";
import "./SyncCodeModal.css";

export default function SyncCodeModal({ anonId, onClose }) {
  const [code, setCode] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  async function handleGenerateCode() {
    setLoading(true);
    setError("");

    try {
      const res = await fetch(`${API_BASE}/api/auth/generate-code`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ anonId }),
      });

      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to generate code");
        return;
      }

      setCode(data.code);
    } catch (err) {
      setError("Network error. Try again.");
    } finally {
      setLoading(false);
    }
  }

  function handleCopyCode() {
    navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-content" onClick={(e) => e.stopPropagation()}>
        <button className="modal-close" onClick={onClose}>✕</button>

        {code ? (
          <div className="sync-code-display">
            <h2>📱 Your sync code</h2>
            <p>Go to your other device and enter this code in the Sync settings.</p>
            <p style={{ fontSize: "12px", opacity: 0.7 }}>Expires in 24 hours</p>

            <div className="code-box">
              <code>{code}</code>
              <button onClick={handleCopyCode} className="copy-btn">
                {copied ? "✓" : "Copy"}
              </button>
            </div>

            <button onClick={onClose} className="done-btn">
              Done
            </button>
          </div>
        ) : (
          <div className="sync-generate">
            <h2>Sync to another device</h2>
            <p>Generate a one-time code to sync your premium and stats on another device.</p>

            {error && <div className="error">{error}</div>}

            <button onClick={handleGenerateCode} disabled={loading} className="generate-btn">
              {loading ? "Generating..." : "Generate Code"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}