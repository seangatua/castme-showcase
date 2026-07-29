import { getTodayLocalState } from "./localResults";

export function FilmIcon() {
  return (
    <svg width="28" height="28" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <rect x="1" y="3.5" width="14" height="9" rx="1.5" />
      <line x1="4" y1="3.5" x2="4" y2="12.5" />
      <line x1="12" y1="3.5" x2="12" y2="12.5" />
      <line x1="1" y1="6" x2="4" y2="6" />
      <line x1="12" y1="6" x2="15" y2="6" />
      <line x1="1" y1="10" x2="4" y2="10" />
      <line x1="12" y1="10" x2="15" y2="10" />
    </svg>
  );
}

export function TVIcon() {
  return (
    <svg width="28" height="28" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <rect x="1" y="5" width="14" height="7" rx="1.5" />
      <polyline points="5,5 8,2.5 11,5" />
      <line x1="5.5" y1="12" x2="5.5" y2="14" />
      <line x1="10.5" y1="12" x2="10.5" y2="14" />
      <line x1="4" y1="14" x2="12" y2="14" />
    </svg>
  );
}

export function GridIcon() {
  return (
    <svg width="28" height="28" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <rect x="1" y="1" width="6" height="6" rx="1" />
      <rect x="9" y="1" width="6" height="6" rx="1" />
      <rect x="1" y="9" width="6" height="6" rx="1" />
      <rect x="9" y="9" width="6" height="6" rx="1" />
    </svg>
  );
}

function ChainIcon() {
  return (
    <svg width="28" height="28" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="4" cy="4" r="2.5" />
      <circle cx="12" cy="12" r="2.5" />
      <line x1="6" y1="6" x2="10" y2="10" />
      <circle cx="8" cy="8" r="1" fill="currentColor" stroke="none" />
    </svg>
  );
}

function MessageIcon() {
  return (
    <svg width="28" height="28" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M1.5 3.5h13v8h-8L3 14v-2.5H1.5v-8z" />
      <line x1="4" y1="6.5" x2="11" y2="6.5" />
      <line x1="4" y1="9" x2="8.5" y2="9" />
    </svg>
  );
}

const GAMES = [
  {
    id: "movies",
    label: "Movies",
    icon: FilmIcon,
    kind: "cast",
    storagePrefix: "casted-v2",
    notPlayedSubtitle: "Today's puzzle · not played",
  },
  {
    id: "tv",
    label: "TV Shows",
    icon: TVIcon,
    kind: "cast",
    storagePrefix: "casted-tv-v2",
    notPlayedSubtitle: "Today's puzzle · not played",
  },
  {
    id: "connections",
    label: "Connections",
    icon: GridIcon,
    kind: "connections",
    storagePrefix: "casted-connections-v1",
    notPlayedSubtitle: "Today's grid · not played",
  },
  {
    id: "sixdegrees",
    label: "Six Degrees",
    icon: ChainIcon,
    kind: "sixdegrees",
    storagePrefix: "casted-sixdegrees-v1",
    notPlayedSubtitle: "Today's puzzle · not played",
  },
];

// A row of small tile outlines mimicking the flip-card cast tiles —
// filled/lit ones are cast members already revealed, the rest stay outlined.
// Once the puzzle is finished, `outcome` ("won"/"lost") takes over and every
// tile shows as one solid color instead of per-guess reveal state — a quick
// win/loss read at a glance, not a blow-by-blow of the finished game.
function CastProgressTiles({ attemptStates, outcome }) {
  const tiles = outcome ? new Array(attemptStates.length || 6).fill(true) : attemptStates;
  const outcomeClass = outcome === "won" ? " solved" : outcome === "lost" ? " failed" : "";
  return (
    <div className="hub-progress-tiles">
      {tiles.map((s, i) => (
        <span
          key={i}
          className={"hub-progress-tile" + (outcome || (s && s !== "empty") ? " filled" : "") + outcomeClass}
        />
      ))}
    </div>
  );
}

// A single rounded square, blank when nothing's solved yet — each solved
// group adds one more colored band stacked from the top, in solve order,
// mirroring the real board's solved rows until all 4 fill it in. Once
// finished, `outcome` takes over and all 4 bands show one solid color
// (green solved, red missed) instead of per-tier solve colors.
function ConnectionsProgressCard({ lockedGroups, outcome }) {
  const bands = outcome ? [0, 1, 2, 3] : lockedGroups;
  const outcomeClass = outcome === "won" ? "outcome-won" : "outcome-failed";
  return (
    <div className="hub-connections-preview">
      {bands.map((g, i) => (
        <div key={outcome ? i : g.tier} className={`hub-connections-band ${outcome ? outcomeClass : `tier-${g.tier}`}`} />
      ))}
    </div>
  );
}

function buildFinishedSubtitle(game, state) {
  if (state.status === "won") {
    if (game.kind === "sixdegrees") {
      const links = (state.path || []).filter((n) => n.type === "film").length;
      return `Connected in ${links} link${links === 1 ? "" : "s"}`;
    }
    if (game.kind === "connections") {
      const m = state.mistakes ?? 0;
      return `Solved with ${m} mistake${m === 1 ? "" : "s"}`;
    }
    const guessesUsed = (state.attemptStates || []).filter((s) => s && s !== "empty").length;
    return `Solved in ${guessesUsed}`;
  }
  return "Missed today";
}

export default function GameHub({ onSelectGame, onSelectArchive, lockedGameIds = [], onSelectLocked, onVoteSixDegrees, onOpenFeedback }) {
  return (
    <div className="hub-grid">
      {GAMES.map((game) => {
        const Icon = game.icon;
        const isLocked = lockedGameIds.includes(game.id);

        if (isLocked) {
          return (
            <div key={game.id} className="hub-card hub-card-locked">
              <div className="hub-card-columns hub-card-blur-wrap">
                <div className="hub-card-left">
                  <span className="hub-card-icon">
                    <Icon />
                  </span>
                  <div className="hub-card-body">
                    <span className="hub-card-label">{game.label}</span>
                    <span className="hub-card-subtitle">{game.notPlayedSubtitle}</span>
                  </div>
                </div>
                <div className="hub-card-right">
                  <span className="hub-card-pill hub-card-pill-play">Play now</span>
                </div>
              </div>
              <div className="hub-card-locked-badge">Early access</div>
              <div className="hub-card-actions">
                <button
                  type="button"
                  className="hub-card-action-btn hub-card-play-btn"
                  onClick={() => onSelectLocked?.(game.id)}
                >
                  Learn more →
                </button>
              </div>
            </div>
          );
        }

        const state = getTodayLocalState(game.storagePrefix);

        let pillClass = "hub-card-pill-play";
        let pillLabel = "Play now";
        let subtitle = game.notPlayedSubtitle;
        let finishedNote = null;
        let cta = "Play today ▷";
        let progress = null;

        // Six Degrees' "Start over for a better score" resets the LIVE
        // path/status back to a fresh "playing" attempt on purpose (so the
        // board itself can render a genuinely new attempt) -- but that
        // means state.status alone can no longer tell "never played" apart
        // from "solved it once already, now restarting." lastCompletedSummary
        // is the sticky signal that survives a restart specifically so the
        // hub can still show "Solved" here instead of falling through to
        // "not played today," which is what the live status/path alone
        // would otherwise (incorrectly) suggest.
        const sixDegreesRestartedWithNoNewProgress =
          game.kind === "sixdegrees" &&
          state?.status === "playing" &&
          (state.path || []).length <= 1 &&
          !!state.lastCompletedSummary;

        if (state?.status === "won" || state?.status === "lost" || sixDegreesRestartedWithNoNewProgress) {
          const won = state.status === "won" || sixDegreesRestartedWithNoNewProgress;
          pillClass = won ? "hub-card-pill-won" : "hub-card-pill-lost";
          pillLabel = won ? "Solved" : "Missed";
          if (sixDegreesRestartedWithNoNewProgress) {
            const links = state.lastCompletedSummary.degreesUsed;
            subtitle = `Connected in ${links} link${links === 1 ? "" : "s"}`;
            cta = "Continue →"; // restarting really does drop them back into a live board, not a static recap
          } else {
            subtitle = buildFinishedSubtitle(game, state);
            cta = "View recap →";
          }
          finishedNote = won ? "Continue your streak tomorrow!" : "Try again tomorrow";
          progress = game.kind === "connections"
            ? <ConnectionsProgressCard lockedGroups={state.lockedGroups || []} outcome={state.status} />
            : game.kind === "sixdegrees"
            ? null
            : <CastProgressTiles attemptStates={state.attemptStates || []} outcome={state.status} />;
        } else if (state?.status === "playing") {
          const hasProgress =
            game.kind === "connections"
              ? (state.lockedGroups || []).length > 0 || (state.guessHistory || []).length > 0
              : game.kind === "sixdegrees"
              ? (state.path || []).length > 1
              : (state.attemptStates || []).some((s) => s && s !== "empty");

          if (hasProgress) {
            pillClass = "hub-card-pill-continue";
            pillLabel = "Continue";
            cta = "Continue →";
            if (game.kind === "connections") {
              const solved = (state.lockedGroups || []).length;
              subtitle = `${solved} of 4 groups solved`;
              progress = <ConnectionsProgressCard lockedGroups={state.lockedGroups || []} />;
            } else if (game.kind === "sixdegrees") {
              const links = (state.path || []).filter((n) => n.type === "film").length;
              subtitle = `${links} link${links === 1 ? "" : "s"} so far`;
            } else {
              const attemptStates = state.attemptStates || [];
              const revealed = attemptStates.filter((s) => s && s !== "empty").length;
              subtitle = `Guess ${revealed} of ${attemptStates.length}`;
              progress = <CastProgressTiles attemptStates={attemptStates} />;
            }
          }
        }

        return (
          <div key={game.id} className="hub-card">
            <div className="hub-card-columns">
              <div className="hub-card-left">
                <span className="hub-card-icon">
                  <Icon />
                </span>
                <div className="hub-card-body">
                  <span className="hub-card-label">
                    {game.label}
                    {/* Premium players get straight into Six Degrees (no
                        lock), but it's still genuinely in beta -- inline
                        next to the name (not the top-right corner badge
                        the LOCKED card uses) so it reads as "here, but
                        early" rather than "locked." */}
                    {game.id === "sixdegrees" && (
                      <span className="hub-card-early-access-inline">Early access</span>
                    )}
                  </span>
                  <span className="hub-card-subtitle">{subtitle}</span>
                  {finishedNote && <span className="hub-card-note">{finishedNote}</span>}
                </div>
              </div>
              <div className="hub-card-right">
                <span className={"hub-card-pill " + pillClass}>{pillLabel}</span>
                {progress}
              </div>
            </div>
            <div className="hub-card-actions">
              <button
                type="button"
                className="hub-card-action-btn hub-card-play-btn"
                onClick={() => onSelectGame(game.id)}
              >
                {cta}
              </button>
              <button
                type="button"
                className="hub-card-action-btn hub-card-archive-btn"
                onClick={() => onSelectArchive(game.id)}
              >
                Archive
              </button>
              {game.id === "sixdegrees" && (
                <button
                  type="button"
                  className="hub-card-action-btn hub-card-vote-btn"
                  onClick={() => onVoteSixDegrees?.()}
                >
                  Vote on this mode
                </button>
              )}
            </div>
          </div>
        );
      })}

      <div className="hub-card hub-card-feedback">
        <div className="hub-card-columns">
          <div className="hub-card-left">
            <span className="hub-card-icon">
              <MessageIcon />
            </span>
            <div className="hub-card-body">
              <span className="hub-card-label">Feedback</span>
              <span className="hub-card-subtitle">Suggest an idea, or vote on someone else's</span>
            </div>
          </div>
        </div>
        <div className="hub-card-actions">
          <button
            type="button"
            className="hub-card-action-btn hub-card-play-btn"
            onClick={() => onOpenFeedback?.()}
          >
            Open board →
          </button>
        </div>
      </div>
    </div>
  );
}
