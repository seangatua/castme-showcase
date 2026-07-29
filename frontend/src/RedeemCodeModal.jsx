import { useState } from "react";
import { API_BASE, fetchPuzzle, fetchTVPuzzle, fetchConnectionsPuzzle, revealConnectionsAll } from "./api";
import "./RedeemCodeModal.css";

// Approximates the colored attempt-result row from just a status + attempt
// count — no per-attempt guess text is ever persisted anywhere, for any
// mode, so this is the best available reconstruction (last attempt is the
// win; everything before it "wrong"). Always the FULL fixed-size array
// (6 guesses, or 3 in Hard Mode) — GameBoard never shrinks attemptStates to
// however many guesses were actually used, it just leaves the unused tail
// as "empty". This matters beyond cosmetics: the hub's finished-game tile
// count reads attemptStates.length directly (GameHub.jsx's
// CastProgressTiles), so a truncated array understates solved tiles on the
// hub (e.g. "won in 1" showing a single tile instead of the full row).
function synthesizeAttemptStates(status, attempts, isHardMode) {
  const total = isHardMode ? 3 : 6;
  const used = Math.max(1, Math.min(total, attempts || total));
  const arr = Array(total).fill("empty");
  for (let i = 0; i < used - 1; i++) arr[i] = "wrong";
  arr[used - 1] = status === "won" ? "correct" : "wrong";
  return arr;
}

// Hydrates this device's local "finished today" cache for a movie/TV game
// from the backend's existingResult, so the hub and recap immediately
// reflect a result that was actually played on another device. Best-effort:
// any failure just leaves this device showing "Play now" until it visits
// the mode itself, exactly like before this existed.
async function hydrateGameCache(fetchFn, storagePrefix) {
  const puzzle = await fetchFn("today");
  if (!puzzle?.existingResult) return;
  const { status, attempts, isHardMode } = puzzle.existingResult;
  const key = `${storagePrefix}-${puzzle.gameNumber}-${puzzle.date}`;
  localStorage.setItem(
    key,
    JSON.stringify({
      status,
      guessesLeft: 0,
      attemptStates: synthesizeAttemptStates(status, attempts, isHardMode),
      statsRecorded: true,
    })
  );
}

async function hydrateConnectionsCache() {
  const puzzle = await fetchConnectionsPuzzle("today");
  if (!puzzle?.existingResult) return;
  const { status, mistakes } = puzzle.existingResult;
  const { groups } = await revealConnectionsAll({ gameNumber: puzzle.gameNumber, solvedMovieIds: [] });
  const key = `casted-connections-v1-${puzzle.gameNumber}-${puzzle.date}`;
  localStorage.setItem(
    key,
    JSON.stringify({
      status,
      mistakes,
      revealedGroups: groups,
    })
  );
}

export default function RedeemCodeModal({ onClose, onRedeemed, initialCode = "" }) {
  const [code, setCode] = useState(initialCode);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleRedeem(e) {
    e.preventDefault();
    if (!code.trim()) return;

    setLoading(true);
    setError("");

    try {
      const res = await fetch(`${API_BASE}/api/auth/redeem-code`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: code.toUpperCase() }),
      });

      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Invalid code");
        return;
      }

      // Adopt the origin device's identity outright — every subsequent
      // call anywhere in the app reads this key (getOrCreateAnonId in
      // api.js), so once onRedeemed()'s reload happens, this device is
      // reading/writing the exact same stats rows as the other device,
      // not a one-time copy that can drift apart again.
      localStorage.setItem("casted_anon_id", data.anonId);

      // Best-effort: show whatever this identity already finished today on
      // this device's hub/recap immediately, without needing to open each
      // mode first. Never blocks the redeem flow — worst case on failure is
      // today's existing "Play now until you visit the mode" behavior.
      await Promise.allSettled([
        hydrateGameCache(fetchPuzzle, "casted-v2"),
        hydrateGameCache(fetchTVPuzzle, "casted-tv-v2"),
        hydrateConnectionsCache(),
      ]);

      window.history.replaceState({}, document.title, window.location.pathname);
      onRedeemed();
    } catch (err) {
      setError("Network error. Try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-content" onClick={(e) => e.stopPropagation()}>
        <button className="modal-close" onClick={onClose}>✕</button>

        <form onSubmit={handleRedeem} className="redeem-form">
          <h2>📱 Redeem sync code</h2>
          <p>Enter the code from your other device</p>

          <input
            type="text"
            placeholder="ABC123"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            disabled={loading}
            maxLength="6"
            required
            autoFocus
            className="code-input"
          />

          {error && <div className="error">{error}</div>}

          <button type="submit" disabled={loading || !code.trim()} className="redeem-btn">
            {loading ? "Verifying..." : "Redeem"}
          </button>
        </form>
      </div>
    </div>
  );
}
