import { useEffect, useState } from "react";
import { fetchFeedback, submitFeedback, voteFeedback } from "./api";

const MAX_TEXT_LENGTH = 300;

export default function FeedbackBoard({ isOpen, onClose }) {
  const [suggestions, setSuggestions] = useState([]);
  const [loading, setLoading] = useState(false);
  const [text, setText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitMsg, setSubmitMsg] = useState(null);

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

  useEffect(() => {
    if (!isOpen) return;
    setLoading(true);
    fetchFeedback()
      .then((data) => setSuggestions(data?.suggestions || []))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [isOpen]);

  if (!isOpen) return null;

  async function handleSubmit(e) {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || submitting) return;
    setSubmitting(true);
    setSubmitMsg(null);
    try {
      await submitFeedback(trimmed);
      setText("");
      setSubmitMsg("Thanks! It'll show up here once we've reviewed it.");
    } catch (err) {
      setSubmitMsg(err.message || "Something went wrong — try again.");
    } finally {
      setSubmitting(false);
    }
  }

  // Optimistic toggle -- reflects the click immediately, and falls back to
  // a real refetch on failure rather than trying to hand-unwind the
  // optimistic state (simpler, and a failed vote is rare enough that an
  // extra round trip on the unhappy path is a fine trade). Clicking the
  // same direction again clears the vote (back to 0); clicking the other
  // direction switches it -- both are just "move myVote to its new value
  // and adjust the net score by the difference."
  async function handleVote(id, value) {
    setSuggestions((prev) =>
      prev.map((s) => {
        if (s.id !== id) return s;
        const newMyVote = s.myVote === value ? 0 : value;
        return { ...s, myVote: newMyVote, votes: s.votes + (newMyVote - s.myVote) };
      })
    );
    const result = await voteFeedback(id, value);
    if (!result) {
      fetchFeedback().then((data) => setSuggestions(data?.suggestions || []));
    }
  }

  const sorted = [...suggestions].sort(
    (a, b) => b.votes - a.votes || new Date(b.createdAt) - new Date(a.createdAt)
  );

  return (
    <div className="feedback-board-page">
      <header className="feedback-board-header">
        <h2 className="feedback-board-title">Suggest a feature</h2>
        <button className="htp-close-btn" onClick={onClose} aria-label="Close">
          ×
        </button>
      </header>

      <div className="feedback-board-content">
        <div className="feedback-board-layout">
          <div className="feedback-sidebar">
            <form className="feedback-submit-form" onSubmit={handleSubmit}>
              <textarea
                className="feedback-submit-input"
                placeholder="What should we build next?"
                value={text}
                maxLength={MAX_TEXT_LENGTH}
                onChange={(e) => setText(e.target.value)}
                rows={4}
              />
              <button type="submit" className="htp-primary-btn" disabled={submitting || !text.trim()}>
                {submitting ? "Submitting…" : "Submit idea"}
              </button>
            </form>
            {submitMsg && <p className="htp-tip feedback-submit-msg">{submitMsg}</p>}
          </div>

          <div className="feedback-grid">
            {loading && <p className="htp-tip">Loading ideas…</p>}
            {!loading && sorted.length === 0 && (
              <p className="htp-tip">No ideas yet — be the first!</p>
            )}
            {sorted.map((s) => (
              <div key={s.id} className="feedback-card">
                <p className="feedback-item-text">{s.text}</p>
                <div className="feedback-vote-group">
                  <button
                    type="button"
                    className={"feedback-vote-btn feedback-vote-up" + (s.myVote === 1 ? " voted" : "")}
                    onClick={() => handleVote(s.id, 1)}
                    aria-label={s.myVote === 1 ? "Remove upvote" : "Upvote"}
                  >
                    ▲
                  </button>
                  <span className="feedback-vote-count">{s.votes}</span>
                  <button
                    type="button"
                    className={"feedback-vote-btn feedback-vote-down" + (s.myVote === -1 ? " voted" : "")}
                    onClick={() => handleVote(s.id, -1)}
                    aria-label={s.myVote === -1 ? "Remove downvote" : "Downvote"}
                  >
                    ▼
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
