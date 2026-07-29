import { useEffect, useState } from "react";
import { createCheckoutSession, requestRestoreLink, createPortalSession, trackEvent } from "./api";
import SyncCodeModal from "./SyncCodeModal";
import RedeemCodeModal from "./RedeemCodeModal";
import { getOrCreateAnonId } from "./api";

const PLANS_COPY = {
  "bot-replay": {
    title: "Unlock Bot Replay",
    desc: "See how CastMe's own bot would have solved today's puzzle — plus the full archive, Hard Mode, and stats depth, all with Premium.",
  },
  archive: {
    title: "Never hit a locked puzzle again",
    desc: "You get the last 2 days free — Premium unlocks the entire archive across Movies, TV Shows, and Connections, for good. Plus Hard Mode, Bot Replay, and stats depth.",
  },
  stats: {
    title: "Unlock Stats Depth",
    desc: "See your rank vs. all players, hardest solves, best categories, and most-recognized actors — plus the full archive, Hard Mode, and CastMe Replay Bot.",
  },
  default: {
    title: "Unlock CastMe Premium",
    desc: "The full puzzle archive across Movies, TV Shows, and Connections, Hard Mode, stats depth, and Bot Replay — plus Early Access to Six Degrees, our newest mode, before it opens to everyone.",
  },
};

const COMPARE_ROWS = [
  { label: "Today's Movies, TV & Connections puzzles", free: true, premium: true },
  { label: "Last 2 days of every archive", free: true, premium: true },
  { label: "Full archive — every past puzzle, all 3 modes", free: false, premium: true },
  { label: "Hard Mode", free: false, premium: true },
  { label: "Bot Replay", free: false, premium: true },
  { label: "Stats Depth", free: false, premium: true },
  { label: "Early Access to new games", free: false, premium: true },
];

export default function PremiumModal({ isOpen, onClose, isPremium, reason, startView = "plans" }) {
  const [view, setView] = useState(startView); // "plans" | "compare" | "restore" | "restoreSent" | "sync" | "redeem"
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [showSyncCode, setShowSyncCode] = useState(false);
  const [showRedeemCode, setShowRedeemCode] = useState(false);

  useEffect(() => {
    if (isOpen) setView(startView || "plans");
  }, [isOpen, startView]);

  // Funnel visibility: was the paywall even seen, and by whom (already-premium
  // users open this via "Manage subscription", so isPremium distinguishes
  // that from a real paywall hit) and why (reason = which gate triggered it).
  useEffect(() => {
    if (isOpen) {
      trackEvent("premium_modal_viewed", {
        meta: { reason: reason || "default", startView: startView || "plans", isPremium: !!isPremium, gameType: "premium" },
      });
    }
  }, [isOpen]);

  if (!isOpen) return null;

  // If showing SyncCodeModal, render that instead
  if (showSyncCode) {
    return (
      <div className="premium-overlay" onClick={(e) => {
        if (e.target === e.currentTarget) setShowSyncCode(false);
      }}>
        <SyncCodeModal
          anonId={getOrCreateAnonId()}
          onClose={() => setShowSyncCode(false)}
        />
      </div>
    );
  }

  // If showing RedeemCodeModal, render that instead
  if (showRedeemCode) {
    return (
      <div className="premium-overlay" onClick={(e) => {
        if (e.target === e.currentTarget) setShowRedeemCode(false);
      }}>
        <RedeemCodeModal
          onClose={() => setShowRedeemCode(false)}
          onRedeemed={() => {
            setShowRedeemCode(false);
            onClose();
            window.location.reload();
          }}
        />
      </div>
    );
  }

  const copy = PLANS_COPY[reason] || PLANS_COPY.default;

  const handleBackdropClick = (e) => {
    if (e.target === e.currentTarget) onClose();
  };

  async function handlePlan(plan) {
    trackEvent("premium_plan_clicked", { meta: { plan, reason: reason || "default", gameType: "premium" } });
    setLoading(true);
    setError("");
    try {
      const url = await createCheckoutSession({ plan });
      trackEvent("premium_checkout_started", { meta: { plan, reason: reason || "default", gameType: "premium" } });
      window.location.href = url;
    } catch {
      trackEvent("premium_checkout_failed", { meta: { plan, reason: reason || "default", gameType: "premium" } });
      setError("Couldn't start checkout. Try again in a moment.");
      setLoading(false);
    }
  }

  async function handleManage() {
    setLoading(true);
    setError("");
    try {
      const url = await createPortalSession();
      window.location.href = url;
    } catch (err) {
      if (err?.status === 404) {
        // Premium but no stripe_customer_id -- a grandfathered account, not
        // a failure. There's genuinely no subscription to manage/cancel.
        setView("grandfathered");
      } else {
        setError("Couldn't open the billing portal. Try again in a moment.");
      }
      setLoading(false);
    }
  }

  async function handleRestoreRequest() {
    if (!email) return;
    setLoading(true);
    setError("");
    try {
      await requestRestoreLink({ email });
      setView("restoreSent");
    } catch {
      setError("Something went wrong. Try again in a moment.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="premium-overlay" onClick={handleBackdropClick}>
      <div className="premium-card" onClick={(e) => e.stopPropagation()}>
        <button className="premium-close" onClick={onClose} aria-label="Close">×</button>
        <div className="premium-icon">🎬</div>

        {view === "grandfathered" ? (
          <>
            <div className="premium-title">You're grandfathered in 🎉</div>
            <div className="premium-desc">
              You've got CastMe Premium for life — there's no subscription to
              manage, nothing to cancel, and no bill ever coming. Thank you for playing early and often!
            </div>
            <button className="premium-cta" onClick={() => setView("plans")}>
              Got it
            </button>
          </>
        ) : isPremium ? (
          <>
            <div className="premium-title">You're Premium</div>
            <div className="premium-desc">
              The full archive across Movies, TV Shows, and Connections, Hard
              Mode, Stats Depth, and Bot Replay are all unlocked — plus Early
              Access to Six Degrees while it's in beta. Thanks for supporting
              CastMe.
            </div>

            {/* NEW: Sync to another device section (for everyone) */}
            <div style={{ display: "flex", flexDirection: "column", gap: "12px", marginTop: "24px" }}>
              <button 
                className="premium-cta" 
                onClick={() => setShowSyncCode(true)} 
                disabled={loading}
              >
                📱 Sync to another device
              </button>
              <button 
                className="premium-cta premium-cta-secondary" 
                onClick={() => setShowRedeemCode(true)} 
                disabled={loading}
              >
                Or enter a sync code
              </button>
            </div>

            <button className="premium-cta" onClick={handleManage} disabled={loading} style={{ marginTop: "12px" }}>
              {loading ? "Opening…" : "Manage subscription"}
            </button>
          </>
        ) : view === "plans" || view === "compare" ? (
          <>
            <div className="premium-title">{copy.title}</div>
            <div className="premium-desc">{copy.desc}</div>

            <table className="premium-compare-table">
              <thead>
                <tr>
                  <th></th>
                  <th>Free</th>
                  <th>Premium</th>
                </tr>
              </thead>
              <tbody>
                {COMPARE_ROWS.map((row) => (
                  <tr key={row.label}>
                    <td>{row.label}</td>
                    <td className={row.free ? "yes" : "no"}>{row.free ? "✓" : "✕"}</td>
                    <td className={row.premium ? "yes" : "no"}>{row.premium ? "✓" : "✕"}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="premium-plans">
              <button className="premium-cta premium-cta-secondary" onClick={() => handlePlan("monthly")} disabled={loading}>
                $2.99 / month
              </button>
              <button className="premium-cta" onClick={() => handlePlan("annual")} disabled={loading}>
                $19.99 / year <span className="premium-save-badge">Just $1.67/mo — 5 months free</span>
              </button>
            </div>

            <p className="premium-fineprint">
              <strong>Cancel anytime, no commitment.</strong> Subscriptions
              renew automatically at the price shown above unless canceled at
              least 24 hours before the end of the current billing period.
              Manage or cancel anytime from "Manage subscription" in the app.
            </p>

            <button className="premium-link" type="button" onClick={() => setView("restore")}>
              Already premium on another device?
            </button>

            {/* Sync options for free users too — generate (this device -> another)
                and redeem (another device -> this one) both need to be here,
                not just generate, or a free user has no way to receive a
                synced code at all. */}
            <div style={{ marginTop: "16px", paddingTop: "16px", borderTop: "1px solid rgba(99, 102, 241, 0.2)", display: "flex", flexDirection: "column", gap: "8px" }}>
              <button className="premium-link" type="button" onClick={() => setShowSyncCode(true)}>
                📱 Sync your stats to another device
              </button>
              <button className="premium-link" type="button" onClick={() => setShowRedeemCode(true)}>
                Or enter a sync code
              </button>
            </div>
          </>
        ) : view === "restore" ? (
          <>
            <div className="premium-title">Restore Premium</div>
            <div className="premium-desc">
              Enter the email you subscribed with and we'll send a link to restore
              Premium on this device.
            </div>
            <input
              className="premium-input"
              type="email"
              placeholder="you@email.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <button className="premium-cta" onClick={handleRestoreRequest} disabled={loading}>
              {loading ? "Sending…" : "Send restore link"}
            </button>
            <button className="premium-link" type="button" onClick={() => setView("plans")}>
              Back
            </button>
          </>
        ) : (
          <>
            <div className="premium-title">Check your email</div>
            <div className="premium-desc">
              If that email has an active subscription, a restore link is on its
              way. It expires in 15 minutes.
            </div>
          </>
        )}

        {error && <div className="premium-error">{error}</div>}
      </div>
    </div>
  );
}