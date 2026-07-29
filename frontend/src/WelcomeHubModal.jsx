import { useEffect } from "react";
import { FilmIcon, TVIcon, GridIcon } from "./GameHub";

// Shown once, only to a genuinely brand-new visitor landing on the hub with
// no stated mode preference (no ?mode= deep-link, no /movies /tvshows
// /connections path) -- gives them a guided pick instead of either forcing
// them into Movies (the old behavior) or leaving them to guess cold across
// four unlabeled tiles. Six Degrees isn't offered here since it's still
// gated behind its own teaser, not a real choice yet.
const MODES = [
  {
    id: "movies",
    label: "Movies",
    icon: FilmIcon,
    desc: "Guess the movie from its cast, one revealed actor at a time.",
  },
  {
    id: "tv",
    label: "TV Shows",
    icon: TVIcon,
    desc: "Same idea, guessing television series instead.",
  },
  {
    id: "connections",
    label: "Connections",
    icon: GridIcon,
    desc: "Group 16 actors into 4 hidden groups by a shared movie or show.",
  },
];

export default function WelcomeHubModal({ isOpen, onClose, onSelectMode }) {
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

  return (
    <div className="htp-backdrop" onClick={handleBackdropClick}>
      <div className="htp-modal welcome-hub-modal">
        <header className="htp-header">
          <h2 className="htp-title">Welcome to CastMe</h2>
          <button className="htp-close-btn" onClick={onClose} aria-label="Close">
            ×
          </button>
        </header>

        <div className="htp-body">
          <p className="htp-tip" style={{ marginBottom: "16px" }}>
            Three daily cast-guessing puzzles. Pick one to start — you can
            always switch between them from the hub.
          </p>

          <div className="welcome-hub-cards">
            {MODES.map((mode) => {
              const Icon = mode.icon;
              return (
                <button
                  key={mode.id}
                  type="button"
                  className="welcome-hub-card"
                  onClick={() => onSelectMode(mode.id)}
                >
                  <span className="welcome-hub-card-icon">
                    <Icon />
                  </span>
                  <span className="welcome-hub-card-body">
                    <span className="welcome-hub-card-label">{mode.label}</span>
                    <span className="welcome-hub-card-desc">{mode.desc}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <footer className="htp-footer">
          <button className="htp-secondary-btn" type="button" onClick={onClose}>
            Just let me look around
          </button>
        </footer>
      </div>
    </div>
  );
}
