import { useEffect } from "react";

// Shown exactly once per visitor, on their first hub landing after this
// feature ships -- copy and CTA depend on `variant`:
//   "trial" -- free/non-premium visitors who haven't voted-or-tried it yet.
//     Offers a real, one-day free play of Six Degrees (no premium needed),
//     so their eventual vote is informed by actually playing it instead of
//     just reading a locked-card description.
//   "nudge" -- premium players who already have full access but have never
//     actually played a Six Degrees game. Just points them at something
//     they're already entitled to.
// See App.jsx for the trigger logic and the trial-access unlock mechanism.
export default function SixDegreesTrialModal({ isOpen, variant, onClose, onAccept }) {
  useEffect(() => {
    if (!isOpen) return;
    const html = document.documentElement;
    const body = document.body;
    html.classList.add("modal-open");
    body.classList.add("modal-open");
    return () => {
      html.classList.remove("modal-open");
      body.classList.remove("modal-open");
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const handleBackdropClick = (e) => {
    if (e.target === e.currentTarget) onClose();
  };

  const isTrial = variant === "trial";

  return (
    <div className="htp-backdrop" onClick={handleBackdropClick}>
      <div className="htp-modal sixdeg-trial-modal">
        <header className="htp-header">
          <h2 className="htp-title">
            {isTrial ? "Try Six Degrees!" : "You have Six Degrees!"}
          </h2>
          <button className="htp-close-btn" onClick={onClose} aria-label="Close">
            ×
          </button>
        </header>

        <div className="htp-body">
          <div className="sixdeg-teaser-shots">
            <img
              src="/sixdegreeswinstate.png"
              alt="Six Degrees puzzle board with a start and end actor"
              className="sixdeg-teaser-shot"
            />
          </div>
          {isTrial ? (
            <>
              <p className="htp-tip" style={{ marginBottom: "16px" }}>
                Six Degrees is our newest mode — connect two actors through a
                chain of shared films.
              </p>
              <p className="htp-tip" style={{ marginBottom: 0, opacity: 0.85 }}>
                Once you finish, we'll ask what you thought — that's what
                actually decides when it opens up for everyone.
              </p>
            </>
          ) : (
            <p className="htp-tip" style={{ marginBottom: 0 }}>
              As a Premium member you already have full access to Six
              Degrees, our newest mode — connect two actors through a chain
              of shared films. Looks like you haven't tried it yet.
            </p>
          )}
        </div>

        <footer className="htp-footer">
          <button className="htp-primary-btn" type="button" onClick={onAccept}>
            {isTrial ? "Play today's puzzle free" : "Play today's puzzle"}
          </button>
          <button className="htp-secondary-btn" type="button" onClick={onClose}>
            Maybe later
          </button>
        </footer>
      </div>
    </div>
  );
}
