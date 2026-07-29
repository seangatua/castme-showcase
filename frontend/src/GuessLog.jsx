export default function GuessLog({ attemptDetails, actors, isTv }) {
  const guesses = attemptDetails.filter((d) => d?.type === "guess" && d.guess);
  if (!guesses.length) return null;

  const arrow = (dir) => (dir === "older" ? "↓" : dir === "newer" ? "↑" : dir === "same" ? "=" : "");
  const won = guesses.some((g) => g.correct);

  // deduction: fold every guess's feedback into bounds + confirmed facts
  let lower = null, upper = null, exact = null;
  const genreSet = new Set(), actorSet = new Set();
  let director = null;
  for (const g of guesses) {
    if (g.correct) continue;
    if (g.guessYear != null) {
      if (g.yearDir === "same") exact = g.guessYear;
      else if (g.yearDir === "newer") lower = lower == null ? g.guessYear : Math.max(lower, g.guessYear);
      else if (g.yearDir === "older") upper = upper == null ? g.guessYear : Math.min(upper, g.guessYear);
    }
    for (const gen of (g.sharedGenres || [])) genreSet.add(gen);
    for (const a of (g.sharedActors || [])) { const n = a?.name || a; if (n) actorSet.add(String(n).toLowerCase()); }
    if (g.creatorMatch && g.guessCreator && !director) director = g.guessCreator;
  }
    let yearText = null;
  if (exact != null) yearText = `${exact}`;
  else if (lower != null && upper != null) yearText = `${lower}—${upper}`;
  else if (lower != null) yearText = `${lower}—`;
  else if (upper != null) yearText = `—${upper}`;
  const genres = [...genreSet];
  const showSummary = !won && (yearText || genres.length || actorSet.size || director);

  return (
    <div className="guess-log">
      {showSummary && (
        <div className="guess-log-summary">
          <span className="gls-label">what you know</span>
          <div className="gls-items">
            {yearText && <span className="gls-item">{yearText}</span>}
            {actorSet.size > 0 && <span className="gls-item">{actorSet.size}/{actors.length} cast</span>}
            {genres.map((gen, k) => <span className="gls-item gls-genre" key={k}>{gen}</span>)}
            {director && <span className="gls-item gls-dir">{isTv ? "Cr." : "Dir."} {director}</span>}
          </div>
        </div>
      )}

      {guesses.map((g, idx) => {
        const shared = new Set((g.sharedActors || []).map((a) => String(a?.name || a).toLowerCase()));
        return (
          <div className={`guess-log-row ${g.correct ? "correct" : ""}`} key={idx}>
            <div className="guess-log-main">
              <div className="guess-log-left">
                <div className="guess-log-titlerow">
                  <span className="guess-log-num">{idx + 1}</span>
                  <span className="guess-log-title">{g.guess}</span>
                    {g.guessYear != null && (
                      <span className="guess-log-year">{g.guessYear}{g.correct ? "" : ` ${arrow(g.yearDir)}`}</span>
                    )}
                </div>
                  {g.guessCreator && (
                    <span className="guess-log-dir">{isTv ? "Cr." : "Dir."} {g.guessCreator}</span>
                  )}
              </div>
              <div className="guess-log-fp">
                {actors.map((actor, j) => (
                  <span key={j}
                    className={`fp-block ${shared.has(String(actor.name || "").toLowerCase()) ? (g.correct ? "fp-correct" : "fp-on") : ""}`} />
                ))}
              </div>
            </div>
            {((g.guessGenres && g.guessGenres.length) || g.creatorMatch) && (
              <div className="guess-log-meta">
                {(() => {
                  const sg = new Set((g.sharedGenres || []).map((x) => String(x).toLowerCase()));
                  return (g.guessGenres || []).map((gen, k) => (
                    <span className={`gl-genre ${sg.has(String(gen).toLowerCase()) ? "matched" : ""}`} key={k}>{gen}</span>
                  ));
                })()}
                {g.creatorMatch && <span className="gl-creator">{isTv ? "creator" : "director"}</span>}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
