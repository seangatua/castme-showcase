import { useState } from "react";

export default function PreviewControlsOverlay({
  hidePreviewBadge,
  setHidePreviewBadge,
  hideHeaderChrome,
  setHideHeaderChrome,
  onRevealNext,
  onReset,
  onJumpPoster,
  onToggleAnswer,
  onSkip,
  onWrong,
  onCorrect,
  onForceWin,
  onForceLoss,
  onHideControls,
}) {
  const [open, setOpen] = useState(true);
  return (
    <div className={"preview-controls" + (open ? "" : " preview-controls-collapsed")}>
      <div className="preview-controls-header">
        <span className="preview-controls-title">Preview Controls</span>
        <div className="preview-controls-actions">
          <label className="preview-toggle">
            <input
              type="checkbox"
              checked={hidePreviewBadge}
              onChange={(e) => setHidePreviewBadge(e.target.checked)}
            />
            <span>Hide badge</span>
          </label>
          <label className="preview-toggle">
            <input
              type="checkbox"
              checked={hideHeaderChrome}
              onChange={(e) => setHideHeaderChrome(e.target.checked)}
            />
            <span>Hide header</span>
          </label>
          <button
            type="button"
            className="preview-minimize"
            onClick={() => setOpen((v) => !v)}
            aria-label="Toggle controls"
            title={open ? "Collapse" : "Expand"}
          >
            {open ? "–" : "+"}
          </button>
          <button
            type="button"
            className="preview-hide-all"
            onClick={onHideControls}
            aria-label="Hide controls"
            title="Hide controls"
          >
            Hide
          </button>
        </div>
      </div>

      {open && (
        <>
          {(onRevealNext || onReset) && (
            <div className="preview-row">
              {onRevealNext && <button className="preview-btn" onClick={onRevealNext}>Reveal next actor</button>}
              {onReset && <button className="preview-btn" onClick={onReset}>Reset</button>}
            </div>
          )}
          {(onJumpPoster || onToggleAnswer) && (
            <div className="preview-row">
              {onJumpPoster && <button className="preview-btn" onClick={onJumpPoster}>Jump to poster</button>}
              {onToggleAnswer && <button className="preview-btn" onClick={onToggleAnswer}>Toggle answer card</button>}
            </div>
          )}
          {(onSkip || onWrong || onCorrect) && (
            <div className="preview-row">
              {onSkip && <button className="preview-btn" onClick={onSkip}>Simulate skip</button>}
              {onWrong && <button className="preview-btn" onClick={onWrong}>Simulate wrong</button>}
              {onCorrect && <button className="preview-btn primary" onClick={onCorrect}>Simulate correct</button>}
            </div>
          )}
          {(onForceWin || onForceLoss) && (
            <div className="preview-row">
              {onForceWin && <button className="preview-btn" onClick={onForceWin}>Force win</button>}
              {onForceLoss && <button className="preview-btn" onClick={onForceLoss}>Force loss</button>}
            </div>
          )}
        </>
      )}
    </div>
  );
}
