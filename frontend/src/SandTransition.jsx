import { useEffect, useState } from "react";

// Full-screen Minecraft-block sand pour, played once when entering Six
// Degrees from the hub. A grid of small square blocks each fall into place
// with a staggered per-cell delay (cascading down-and-across), then the
// whole overlay fades out to reveal the board underneath.
const BLOCK_COLORS = ["#E4E0B8", "#D6D19A", "#BEB878", "#FFFDEA"];
const COLS = 14;
const ROWS = 9;
const POUR_MS = 650;
const FADE_MS = 420;

export default function SandTransition({ onDone }) {
  const [fading, setFading] = useState(false);

  useEffect(() => {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      onDone?.();
      return;
    }
    const t1 = setTimeout(() => setFading(true), POUR_MS);
    const t2 = setTimeout(() => onDone?.(), POUR_MS + FADE_MS);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [onDone]);

  const blocks = [];
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const delay = (r + c) * 13 + ((r * 7 + c * 13) % 11) * 4;
      const color = BLOCK_COLORS[(r * 3 + c) % BLOCK_COLORS.length];
      blocks.push(
        <div
          key={`${r}-${c}`}
          className="sixdeg-sand-block"
          style={{
            left: `${(c / COLS) * 100}%`,
            top: `${(r / ROWS) * 100}%`,
            width: `${100 / COLS + 0.5}%`,
            height: `${100 / ROWS + 0.5}%`,
            background: color,
            animationDelay: `${delay}ms`,
          }}
        />
      );
    }
  }

  return (
    <div className={`sixdeg-sand-transition${fading ? " sixdeg-sand-transition-fade" : ""}`} aria-hidden="true">
      {blocks}
    </div>
  );
}
