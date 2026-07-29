import React, { useEffect, useState } from "react";
import "./App.css";
import { fetchSixDegreesInterest, voteSixDegreesInterest } from "./api";

const RING_SIZE = 96;
const RING_STROKE = 8;
const RING_RADIUS = (RING_SIZE - RING_STROKE) / 2;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

// This ring is a personal "you're counted" flourish, not an aggregate
// progress bar -- it only ever reflects THIS visitor's own vote (empty
// until they vote, full once they have), never the real running total.
// The real tally is intentionally never sent to non-admin clients (see
// GET/POST /api/six-degrees/interest) so there's nothing to bind it to.
function InterestRing({ complete, justVoted }) {
  const offset = complete ? 0 : RING_CIRCUMFERENCE;
  return (
    <div className={"sixdeg-teaser-ring" + (justVoted ? " sixdeg-teaser-ring-pulse" : "")}>
      <svg width={RING_SIZE} height={RING_SIZE} viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}>
        <circle
          cx={RING_SIZE / 2}
          cy={RING_SIZE / 2}
          r={RING_RADIUS}
          fill="none"
          stroke="rgba(107, 90, 52, 0.22)"
          strokeWidth={RING_STROKE}
        />
        <circle
          cx={RING_SIZE / 2}
          cy={RING_SIZE / 2}
          r={RING_RADIUS}
          fill="none"
          stroke="#8f3b23"
          strokeWidth={RING_STROKE}
          strokeLinecap="round"
          strokeDasharray={RING_CIRCUMFERENCE}
          strokeDashoffset={offset}
          transform={`rotate(-90 ${RING_SIZE / 2} ${RING_SIZE / 2})`}
          className="sixdeg-teaser-ring-fill"
        />
      </svg>
      {complete && (
        <svg className="sixdeg-teaser-ring-check" width="30" height="30" viewBox="0 0 24 24" fill="none">
          <path d="M5 12.5L10 17.5L19 7" stroke="#8f3b23" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
    </div>
  );
}

export default function SixDegreesTeaserModal({ isOpen, onClose }) {
  const [hasVoted, setHasVoted] = useState(false);
  const [vote, setVote] = useState(null); // "yes" | "no" | null
  const [voting, setVoting] = useState(false);
  const [justVoted, setJustVoted] = useState(false);
  // true while showing the yes/no buttons again after an existing vote --
  // lets someone who already voted change their mind instead of being
  // locked into their first answer forever.
  const [changingVote, setChangingVote] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setChangingVote(false);
    fetchSixDegreesInterest().then((data) => {
      if (data) {
        setHasVoted(!!data.hasVoted);
        setVote(data.vote || null);
      }
    });
  }, [isOpen]);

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

  const handleVote = async (value) => {
    if (voting) return;
    setVoting(true);
    const result = await voteSixDegreesInterest(value);
    setVoting(false);
    if (result?.hasVoted) {
      setHasVoted(true);
      setVote(result.vote || value);
      setChangingVote(false);
      setJustVoted(true);
      setTimeout(() => setJustVoted(false), 900);
    }
  };

  return (
    <div className="htp-backdrop" onClick={handleBackdropClick}>
      <div className="htp-modal sixdeg-teaser-modal">
        <header className="htp-header">
          <h2 className="htp-title">
            Six Degrees of CastMe
            <span className="sixdeg-teaser-badge">Early access</span>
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

          <ol className="htp-steps">
            <li>
              <strong>Connect two actors</strong> – you're shown a starting
              actor and a target actor. Get from one to the other through a
              chain of shared films.
            </li>
            <li>
              <strong>Name a film, then a costar</strong> – type a film your
              current actor was in, then pick a costar to link to next.
              Repeat until you reach the target.
            </li>
            <li>
              <strong>No limit, no losing</strong> – take as many tries as
              you need; you'll always get there eventually.
            </li>
            <li>
              <strong>Every move is graded</strong> – once you connect,
              you're scored on Efficiency (links vs. the shortest possible
              path) and Obscurity (how deep-cut your links were), combined
              into one overall Score.
            </li>
          </ol>

          <p className="htp-tip">
            In early access right now, while we decide whether it belongs
            on the main hub for everyone. Should it stick around?
          </p>

          <div className="sixdeg-teaser-vote">
            <InterestRing complete={hasVoted} justVoted={justVoted} />
            <div className="sixdeg-teaser-vote-body">
              {hasVoted && !changingVote ? (
                <>
                  <p className="sixdeg-teaser-vote-text">
                    We've logged your vote: <strong>{vote === "no" ? "Nah" : "Yeah"}</strong>
                  </p>
                  <button
                    type="button"
                    className="premium-link sixdeg-teaser-vote-change"
                    onClick={() => setChangingVote(true)}
                  >
                    Change vote
                  </button>
                </>
              ) : (
                <div className="sixdeg-teaser-vote-buttons">
                  <button
                    type="button"
                    className="htp-primary-btn sixdeg-teaser-vote-btn"
                    onClick={() => handleVote("yes")}
                    disabled={voting}
                  >
                    {voting ? "Voting…" : "Yeah, keep it"}
                  </button>
                  <button
                    type="button"
                    className="sixdeg-teaser-vote-btn sixdeg-teaser-vote-btn-no"
                    onClick={() => handleVote("no")}
                    disabled={voting}
                  >
                    {voting ? "Voting…" : "Nah, not for me"}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        <footer className="htp-footer">
          <button className="htp-primary-btn" onClick={onClose}>
            Close
          </button>
        </footer>
      </div>
    </div>
  );
}
