// HowtoPlayModal.jsx
import React, { useEffect } from "react";
import "./App.css"; // reuse your existing styles

export default function HowToPlayModal({ isOpen, onClose, isTV = false, isConnections = false, isSixDegrees = false }) {
  const thing = isTV ? "show" : "movie";
  const maker = isTV ? "Creator" : "Director";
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

  if (isSixDegrees) {
    return (
      <div className="htp-backdrop" onClick={handleBackdropClick}>
        <div className="htp-modal">
          <header className="htp-header">
            <h2 className="htp-title">How to play Six Degrees</h2>
            <button
              className="htp-close-btn"
              onClick={onClose}
              aria-label="Close how to play"
            >
              ×
            </button>
          </header>

          <div className="htp-body">
            <ol className="htp-steps">
              <li>
                <strong>Connect the two actors</strong> – you're shown a
                starting actor and a target actor. Get from one to the other
                through a chain of shared films.
              </li>
              <li>
                <strong>Name a film, then a costar</strong> – type a film your
                current actor was in. If it's real, you'll see who else was
                in it — pick one of them to link to next. Repeat until you
                reach the target.
              </li>
              <li>
                <strong>No limit, no losing</strong> – there's no cap on
                attempts and nothing ends your game early. Take as many tries
                as you need; you'll always get there eventually.
              </li>
              <li>
                <strong>But every move is graded</strong> – once you connect,
                you're scored on Efficiency (links used vs. the shortest
                possible path, minus invalid attempts and hints) and
                Obscurity (how deep-cut your films/actors were compared to
                that shortest path), which combine into one overall Score.
              </li>
              <li>
                <strong>Stuck?</strong> – tap Get a hint to reveal your next
                real link. It's always valid, but it costs you on Efficiency.
              </li>
            </ol>

            <p className="htp-tip">
              Premium unlocks the full Six Degrees archive — every past
              puzzle, not just the last few days — alongside the same
              archive access for Movies, TV Shows, and Connections.
            </p>
          </div>

          <footer className="htp-footer">
            <button className="htp-primary-btn" onClick={onClose}>
              Start connecting
            </button>
          </footer>
        </div>
      </div>
    );
  }

  if (isConnections) {
    return (
      <div className="htp-backdrop" onClick={handleBackdropClick}>
        <div className="htp-modal">
          <header className="htp-header">
            <h2 className="htp-title">How to play Connections</h2>
            <button
              className="htp-close-btn"
              onClick={onClose}
              aria-label="Close how to play"
            >
              ×
            </button>
          </header>

          <div className="htp-body">
            <ol className="htp-steps">
              <li>
                <strong>Group the cast</strong> – tap 4 actors you think all
                appeared together in the same movie or show, then hit Submit.
                Puzzles alternate between an all-movies day and an all-TV-shows
                day (never mixed), with a badge above the grid showing which.
              </li>
              <li>
                <strong>You get 4 mistakes</strong> – a wrong guess counts
                against you. Find all 4 groups before you run out.
              </li>
              <li>
                <strong>Wrong guesses stay selected</strong> – a miss doesn&apos;t
                clear your tiles, so you can tweak and resubmit. Repeating the
                exact same wrong 4 a second time won&apos;t cost you another
                mistake.
              </li>
              <li>
                <strong>Shuffle or deselect anytime</strong> – rearrange the
                grid or clear your picks, free of charge.
              </li>
            </ol>

            <section className="htp-legend">
              <p className="htp-legend-title">What the colors mean</p>

              <div className="htp-legend-example">
                <div className="htp-legend-tiles">
                  <span className="htp-legend-tile htp-legend-tile-yellow" />
                </div>
                <p className="htp-legend-text">
                  <strong>Yellow</strong> is the easiest group — the most
                  recognizable connection.
                </p>
              </div>

              <div className="htp-legend-example">
                <div className="htp-legend-tiles">
                  <span className="htp-legend-tile htp-legend-tile-green" />
                </div>
                <p className="htp-legend-text">
                  <strong>Green</strong> is a little trickier.
                </p>
              </div>

              <div className="htp-legend-example">
                <div className="htp-legend-tiles">
                  <span className="htp-legend-tile htp-legend-tile-blue" />
                </div>
                <p className="htp-legend-text">
                  <strong>Blue</strong> is harder still.
                </p>
              </div>

              <div className="htp-legend-example">
                <div className="htp-legend-tiles">
                  <span className="htp-legend-tile htp-legend-tile-purple" />
                </div>
                <p className="htp-legend-text">
                  <strong>Purple</strong> is the hardest — the most obscure
                  shared credit in the puzzle.
                </p>
              </div>
            </section>

            <p className="htp-tip">
              Premium unlocks the full Connections archive — every past
              puzzle, not just the last few days — alongside the same
              archive access for Movies and TV Shows.
            </p>
          </div>

          <footer className="htp-footer">
            <button className="htp-primary-btn" onClick={onClose}>
              Play today&apos;s grid
            </button>
          </footer>
        </div>
      </div>
    );
  }

  return (
    <div className="htp-backdrop" onClick={handleBackdropClick}>
      <div className="htp-modal">
        <header className="htp-header">
          <h2 className="htp-title">How to play CASTME{isTV ? " — TV Shows" : ""}</h2>
          <button
            className="htp-close-btn"
            onClick={onClose}
            aria-label="Close how to play"
          >
            ×
          </button>
        </header>

        <div className="htp-body">
          <ol className="htp-steps">
            <li>
              <strong>Guess the {thing}</strong> – type a title and submit.
              {" "}If you have TV Shows unlocked, switch modes anytime with the
              toggle next to the title.
            </li>
            <li>
              <strong>Each wrong guess reveals another cast member</strong> – you
              get up to 6 tries (3 in Hard Mode, if you've unlocked it).
            </li>
            <li>
              <strong>Don't recognize the cast yet?</strong> Submit a blank guess
              to <strong>skip</strong> and reveal the next cast member without
              spending a real guess. (Skipping isn't available in Hard Mode.)
            </li>
          </ol>

          {/* Wordle-style legend using your real colors */}
          <section className="htp-legend">
            <p className="htp-legend-title">What the colors mean</p>

            <div className="htp-legend-example">
              <div className="htp-legend-tiles">
                <span className="htp-legend-tile htp-legend-tile-correct" />
                <span className="htp-legend-tile" />
                <span className="htp-legend-tile" />
                <span className="htp-legend-tile" />
                <span className="htp-legend-tile" />
              </div>
              <p className="htp-legend-text">
                <strong>Green</strong> means you guessed the{" "}
                <strong>correct {thing}</strong> for today&apos;s puzzle.
              </p>
            </div>

            <div className="htp-legend-example">
              <div className="htp-legend-tiles">
                <span className="htp-legend-tile" />
                <span className="htp-legend-tile htp-legend-tile-wrong" />
                <span className="htp-legend-tile" />
                <span className="htp-legend-tile" />
                <span className="htp-legend-tile" />
              </div>
              <p className="htp-legend-text">
                <strong>Red</strong> means a <strong>wrong guess</strong> – a new
                actor will be revealed.
              </p>
            </div>

            <div className="htp-legend-example">
              <div className="htp-legend-tiles">
                <span className="htp-legend-tile" />
                <span className="htp-legend-tile" />
                <span className="htp-legend-tile htp-legend-tile-warm" />
                <span className="htp-legend-tile" />
                <span className="htp-legend-tile" />
              </div>
              <p className="htp-legend-text">
                <strong>Amber</strong> means your guess{" "}
                <strong>shares one cast member</strong> with today&apos;s {thing} –
                you&apos;re getting warm. Tap the box to see who.
              </p>
            </div>

            <div className="htp-legend-example">
              <div className="htp-legend-tiles">
                <span className="htp-legend-tile" />
                <span className="htp-legend-tile" />
                <span className="htp-legend-tile" />
                <span className="htp-legend-tile htp-legend-tile-hot" />
                <span className="htp-legend-tile" />
              </div>
              <p className="htp-legend-text">
                <strong>Gold</strong> means your guess{" "}
                <strong>shares two or more cast members</strong> – you&apos;re
                hot, very close.
              </p>
            </div>

            <div className="htp-legend-example">
              <div className="htp-legend-tiles">
                <span className="htp-legend-tile" />
                <span className="htp-legend-tile" />
                <span className="htp-legend-tile htp-legend-tile-skip" />
                <span className="htp-legend-tile" />
                <span className="htp-legend-tile" />
              </div>
              <p className="htp-legend-text">
                <strong>White</strong> means you <strong>skipped</strong> that
                attempt to see the next cast member.
              </p>
            </div>
          </section>

          <section className="htp-legend htp-clues">
            <p className="htp-legend-title">Extra clues after each guess</p>

            <div className="htp-legend-example">
              <span className="htp-clue-badge htp-clue-year">1999 ↑</span>
              <p className="htp-legend-text">
                <strong>Year arrow</strong> – ↑ means the answer came out later,
                ↓ means earlier, = means you nailed the year exactly.
              </p>
            </div>

            <div className="htp-legend-example">
              <span className="htp-clue-badge htp-clue-genre">Action</span>
              <p className="htp-legend-text">
                <strong>Genre tag</strong> – shows a genre your guess shares
                with today&apos;s {thing}.
              </p>
            </div>

            <div className="htp-legend-example">
              <span className="htp-clue-badge htp-clue-dir">
                {maker.slice(0, 3)}. {isTV ? "Shonda Rhimes" : "Nolan"}
              </span>
              <p className="htp-legend-text">
                <strong>{maker} match</strong> – appears when your guess shares
                the same {maker.toLowerCase()} as the answer.
              </p>
            </div>

            <p className="htp-legend-text htp-clue-note">
              Tap <strong>&quot;what you know&quot;</strong> above your guesses
              any time to see the year range, cast overlap, and genres
              you&apos;ve collected so far, all in one place.
            </p>
          </section>

          <p className="htp-tip">
            Premium unlocks TV Shows mode, Hard Mode (3 guesses instead of 6),
            the puzzle archive, and Bot Replay — a breakdown of how CastMe's
            own bot would have solved today's puzzle.
          </p>

        </div>

        <footer className="htp-footer">
          <button className="htp-primary-btn" onClick={onClose}>
            Play today&apos;s puzzle
          </button>
        </footer>
      </div>
    </div>
  );
}
