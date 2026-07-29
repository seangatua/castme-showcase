import { useEffect, useRef } from "react";

// Continuous ambient sand-fall behind the Six Degrees board — small specks
// drifting down and looping, evoking an hourglass. Purely decorative
// (aria-hidden, pointer-events:none via CSS), skipped under
// prefers-reduced-motion since it never stops on its own.
// Two warm golden-amber tones mixed in (pulled from the scroll-painting
// reference's dominant wash) alongside the original sand shades, so a few
// specks read as gold against the khaki rather than every particle being
// the same tone.
const PARTICLE_COLORS = ["#BEB878", "#D6D19A", "#FFFDEA", "#8F8A55", "#D4A428", "#C9962A"];

// fullPage: sized to the viewport (position:fixed, covers the whole
// page — header, search controls, everything) instead of just whichever
// element it's mounted inside.
export default function SandTrickle({ density = 55, fullPage = false }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;

    const canvas = canvasRef.current;
    const parent = canvas?.parentElement;
    if (!canvas || (!fullPage && !parent)) return;
    const ctx = canvas.getContext("2d");

    let w = 0;
    let h = 0;
    let particles = [];
    let raf;

    function resize() {
      w = fullPage ? window.innerWidth : parent.offsetWidth;
      h = fullPage ? window.innerHeight : parent.offsetHeight;
      canvas.width = w;
      canvas.height = h;
    }

    function seed() {
      particles = Array.from({ length: fullPage ? density * 2 : density }, () => ({
        x: Math.random() * w,
        y: Math.random() * h,
        r: 0.6 + Math.random() * 1.5,
        speed: 0.2 + Math.random() * 0.5,
        drift: (Math.random() - 0.5) * 0.12,
        color: PARTICLE_COLORS[Math.floor(Math.random() * PARTICLE_COLORS.length)],
        alpha: 0.12 + Math.random() * 0.26,
      }));
    }

    resize();
    seed();
    const ro = fullPage ? null : new ResizeObserver(resize);
    if (fullPage) window.addEventListener("resize", resize);
    else ro.observe(parent);

    function tick() {
      ctx.clearRect(0, 0, w, h);
      for (const p of particles) {
        p.y += p.speed;
        p.x += p.drift;
        if (p.y > h + 4) {
          p.y = -4;
          p.x = Math.random() * w;
        }
        ctx.globalAlpha = p.alpha;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      raf = requestAnimationFrame(tick);
    }
    tick();

    return () => {
      cancelAnimationFrame(raf);
      if (fullPage) window.removeEventListener("resize", resize);
      else ro.disconnect();
    };
  }, [density, fullPage]);

  return (
    <canvas
      ref={canvasRef}
      className={fullPage ? "sixdeg-sand-trickle-canvas-fullpage" : "sixdeg-sand-trickle-canvas"}
      aria-hidden="true"
    />
  );
}
