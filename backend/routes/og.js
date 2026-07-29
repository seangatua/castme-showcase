// routes/og.js — root health string, the share-link HTML page, and the
// canvas-drawn OG share image.
const path = require("path");
const express = require("express");
const { createCanvas, registerFont } = require("canvas");
const Sentry = require("../lib/sentry");
const { decodeShareCode } = require("../lib/shareCode");
const { ogImageLimiter } = require("../lib/rateLimiters");

const router = express.Router();

// Real brand typeface (same one the app itself uses via --font-display),
// registered once at module load so every card renders on-brand instead of
// falling back to a generic system sans.
registerFont(path.join(__dirname, "../assets/fonts/SpaceGrotesk-Bold.ttf"), {
  family: "Space Grotesk",
  weight: "700",
});
registerFont(path.join(__dirname, "../assets/fonts/SpaceGrotesk-Medium.ttf"), {
  family: "Space Grotesk",
  weight: "500",
});

// ---------- root ----------
router.get("/", (req, res) => {
  try {
    res.send("Castme backend is RUNNING.");
  } catch (err) {
    Sentry.captureException(err);
    res.status(500).send("Internal server error");
  }
});

const MODE_META = {
  mv: { label: "Movies", accent: "#818cf8", desc: "Guess the movie from its cast." },
  tv: { label: "TV Shows", accent: "#2dd4bf", desc: "Guess the TV show from its cast." },
  cx: { label: "Connections", accent: "#eab308", desc: "Group the cast by the movie or show they shared." },
};

// 1. The Share Link (The URL users actually copy)
// It builds absolute URLs (using SITE_ORIGIN env if present) and sets og:url + canonical
// so social previews (Twitter/Facebook/etc.) make the preview clickable to the share page.
router.get("/s/:code", (req, res) => {
 try {
  const code = req.params.code;
  const data = decodeShareCode(code);

  // If invalid, just go home
  if (!data) return res.redirect("/");

  const mode = MODE_META[data.gameType] || MODE_META.mv;
  const gameLabel = `CastMe ${mode.label} #${data.gameNum}`;

  // Prefer a configured public origin (set in Render / production),
  // otherwise derive from the incoming request (works for ngrok/testing).
  const origin = (process.env.SITE_ORIGIN || process.env.API_BASE) // prefer SITE_ORIGIN, then API_BASE
    || `${req.protocol}://${req.get("host")}`;

  // Build absolute URLs
  const pageUrl = `${origin.replace(/\/$/, "")}/s/${code}`;
  const imageUrl = `${origin.replace(/\/$/, "")}/api/og/${code}.png`;

  const html = `
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8">
      <title>${gameLabel}</title>
      <meta name="viewport" content="width=device-width, initial-scale=1.0">

      <!-- canonical and og:url so the preview is clickable back to this page -->
      <link rel="canonical" href="${pageUrl}">
      <meta property="og:url" content="${pageUrl}">

      <!-- Twitter / Open Graph -->
      <meta name="twitter:card" content="summary_large_image">
      <meta name="twitter:site" content="@castme">
      <meta name="twitter:title" content="${gameLabel}">
      <meta name="twitter:description" content="${mode.desc} Play free at castme.wtf">
      <meta name="twitter:image" content="${imageUrl}">

      <meta property="og:type" content="website">
      <meta property="og:title" content="${gameLabel}">
      <meta property="og:description" content="${mode.desc} Play free at castme.wtf">
      <meta property="og:image" content="${imageUrl}">
      <meta property="og:image:width" content="1200">
      <meta property="og:image:height" content="630">

      <!-- Immediately redirect to the app (users get sent to the game), but crawlers still read meta -->
      <meta http-equiv="refresh" content="0;url=/?ref=share">
    </head>
    <body style="background: #020617; color: white; display: flex; justify-content: center; align-items: center; height: 100vh; font-family: sans-serif;">
      <p>Redirecting to game...</p>
      <script>window.location.href = "/?ref=share";</script>
    </body>
    </html>
  `;

  res.send(html);
 } catch (err) {
  console.error("Error in /s/:code:", err);
  Sentry.captureException(err);
  res.status(500).send("Internal server error");
 }
});

// ---------- shared card drawing helpers ----------

const WIDTH = 1200;
const HEIGHT = 630;

function hexToRgb(hex) {
  const n = parseInt(hex.replace("#", ""), 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

function rgba(hex, alpha) {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function roundedRectPath(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

// Manual letter-spacing for the small brand wordmark -- node-canvas has no
// ctx.letterSpacing, and the wordmark is the one place tight-kerned bold
// sans reads as generic rather than the app's actual identity.
function fillSpacedText(ctx, text, x, y, spacing) {
  let cursor = x;
  for (const ch of text) {
    ctx.fillText(ch, cursor, y);
    cursor += ctx.measureText(ch).width + spacing;
  }
  return cursor - spacing;
}

// Dark brand base + two soft accent-colored glow blobs, echoing the app's
// own "aurora" background -- deliberately no poster/photo dependency, so
// every card renders identically crisp and never risks a spoiler.
function drawBackground(ctx, accent) {
  ctx.fillStyle = "#05050c";
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  const glowA = ctx.createRadialGradient(180, 80, 0, 180, 80, 520);
  glowA.addColorStop(0, rgba(accent, 0.28));
  glowA.addColorStop(1, rgba(accent, 0));
  ctx.fillStyle = glowA;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  const glowB = ctx.createRadialGradient(WIDTH - 160, HEIGHT - 60, 0, WIDTH - 160, HEIGHT - 60, 480);
  glowB.addColorStop(0, rgba(accent, 0.16));
  glowB.addColorStop(1, rgba(accent, 0));
  ctx.fillStyle = glowB;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
}

function drawHeader(ctx, mode, gameNum) {
  // Brand wordmark, top-left
  ctx.fillStyle = "#f8fafc";
  ctx.font = `700 32px "Space Grotesk"`;
  ctx.textBaseline = "alphabetic";
  fillSpacedText(ctx, "CASTME", 64, 92, 3);

  // Mode pill, top-right -- a solid dot instead of an emoji glyph, since
  // canvas rendering has no guaranteed color-emoji font across environments
  // (confirmed locally: emoji fall back to bare monochrome outlines here).
  ctx.font = `700 24px "Space Grotesk"`;
  const label = `${mode.label.toUpperCase()} #${gameNum}`;
  const textW = ctx.measureText(label).width;
  const dotR = 6;
  const dotGap = 14;
  const padX = 22;
  const pillW = padX + dotR * 2 + dotGap + textW + padX;
  const pillH = 46;
  const pillX = WIDTH - 64 - pillW;
  const pillY = 56;

  roundedRectPath(ctx, pillX, pillY, pillW, pillH, pillH / 2);
  ctx.fillStyle = rgba(mode.accent, 0.16);
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = rgba(mode.accent, 0.5);
  ctx.stroke();

  ctx.fillStyle = mode.accent;
  ctx.beginPath();
  ctx.arc(pillX + padX + dotR, pillY + pillH / 2, dotR, 0, Math.PI * 2);
  ctx.fill();

  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(label, pillX + padX + dotR * 2 + dotGap, pillY + pillH / 2 + 2);
  ctx.textBaseline = "alphabetic";
}

function drawFooterCta(ctx, accent, y) {
  ctx.font = `700 27px "Space Grotesk"`;
  const label = "▶  Play free  ·  castme.wtf";
  const textW = ctx.measureText(label).width;
  const padX = 30;
  const pillW = textW + padX * 2;
  const pillH = 54;
  const pillX = (WIDTH - pillW) / 2;

  roundedRectPath(ctx, pillX, y, pillW, pillH, pillH / 2);
  ctx.fillStyle = accent;
  ctx.fill();

  ctx.fillStyle = "#020617";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(label, WIDTH / 2, y + pillH / 2 + 1);
  ctx.textBaseline = "alphabetic";
}

// ---------- movies / tv card ----------

function drawWordleGrid(ctx, marks, centerY) {
  const BOX_COUNT = 6;
  const BOX_SIZE = 78;
  const BOX_GAP = 16;
  const GRID_WIDTH = BOX_COUNT * BOX_SIZE + (BOX_COUNT - 1) * BOX_GAP;
  const GRID_X = Math.round((WIDTH - GRID_WIDTH) / 2);
  const GRID_Y = Math.round(centerY - BOX_SIZE / 2);

  for (let i = 0; i < BOX_COUNT; i++) {
    const state = Number.isFinite(marks[i]) ? marks[i] : 0;
    const x = Math.round(GRID_X + i * (BOX_SIZE + BOX_GAP));
    const r = Math.round(BOX_SIZE * 0.22);

    roundedRectPath(ctx, x, GRID_Y, BOX_SIZE, BOX_SIZE, r);

    if (state === 1) {
      ctx.fillStyle = "#ef4444";
      ctx.fill();
    } else if (state === 2) {
      ctx.fillStyle = "#22c55e";
      ctx.fill();
    } else if (state === 3) {
      ctx.fillStyle = "rgba(255,255,255,0.85)";
      ctx.fill();
    } else {
      ctx.fillStyle = "rgba(255,255,255,0.08)";
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = "rgba(255,255,255,0.2)";
      ctx.stroke();
    }

    if (state === 1 || state === 2) {
      ctx.save();
      roundedRectPath(ctx, x + 5, GRID_Y + 5, BOX_SIZE - 10, BOX_SIZE - 10, Math.max(5, r - 5));
      ctx.clip();
      ctx.globalAlpha = 0.1;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(x, GRID_Y, BOX_SIZE, BOX_SIZE);
      ctx.restore();
    }
  }
}

// Cells never get removed or recolored once added (green = auto-revealed in
// the fixed reveal order, amber/gold = discovered early via a shared-cast
// "warmth" overlap) -- box size shrinks to fit a reserved zone the same way
// drawConnectionsGrid does, but here both row COUNT (<=7: the row-0 seed
// plus up to 6 attempt rows) and per-row WIDTH can grow, so box size is
// clamped by whichever of height-per-row or width-per-widest-row is
// tighter. Shorter rows left-align under the widest row, forming a staircase.
// Green is reserved for the completion row alone (the celebratory "you
// solved it" moment) -- auto-revealed actors during the progression itself
// get a plain neutral gray so the palette reads as simple: gray = info you
// were just given, orange/gold = info you figured out yourself, green = won.
const CELL_HEX = { auto: "#52525b", amber: "#d97706", gold: "#f59e0b", green: "#22c55e" };

function drawProgressionGrid(ctx, rows, zoneCenterY, zoneHeight) {
  const MAX_ROWS = 7;
  const shownRows = rows.slice(0, MAX_ROWS);
  const rowCount = Math.max(1, shownRows.length);
  const maxCols = Math.max(1, ...shownRows.map((r) => r.length));

  const ROW_GAP = 8;
  const BOX_GAP = 10;
  const USABLE_WIDTH = 1000;
  const byHeight = Math.floor((zoneHeight - (rowCount - 1) * ROW_GAP) / rowCount);
  const byWidth = Math.floor((USABLE_WIDTH - (maxCols - 1) * BOX_GAP) / maxCols);
  const BOX_SIZE = Math.max(16, Math.min(46, byHeight, byWidth));

  const totalH = rowCount * BOX_SIZE + (rowCount - 1) * ROW_GAP;
  const GRID_Y = Math.round(zoneCenterY - totalH / 2);
  const gridPixelWidth = maxCols * BOX_SIZE + (maxCols - 1) * BOX_GAP;
  const GRID_X = Math.round((WIDTH - gridPixelWidth) / 2);
  const r = Math.max(3, Math.round(BOX_SIZE * 0.22));

  shownRows.forEach((row, rowIdx) => {
    const y = GRID_Y + rowIdx * (BOX_SIZE + ROW_GAP);
    row.forEach((cell, colIdx) => {
      const x = GRID_X + colIdx * (BOX_SIZE + BOX_GAP);
      roundedRectPath(ctx, x, y, BOX_SIZE, BOX_SIZE, r);
      ctx.fillStyle = CELL_HEX[cell.type] || "rgba(255,255,255,0.1)";
      ctx.fill();
    });
  });
}

function drawMovieTvCard(ctx, data) {
  const mode = MODE_META[data.gameType] || MODE_META.mv;
  drawBackground(ctx, mode.accent);
  drawHeader(ctx, mode, data.gameNum);

  if (data.format === "progression") {
    const { won, maxAttempts, totalAttemptsUsed, rows } = data;
    const scoreText = won ? `${totalAttemptsUsed}/${maxAttempts}` : `X/${maxAttempts}`;
    const resultLine = won
      ? `Solved in ${totalAttemptsUsed} guess${totalAttemptsUsed === 1 ? "" : "es"}`
      : "Stumped by today's puzzle";

    ctx.textAlign = "center";
    ctx.fillStyle = "#f8fafc";
    ctx.font = `700 116px "Space Grotesk"`;
    ctx.fillText(scoreText, WIDTH / 2, 250);

    ctx.font = `500 28px "Space Grotesk"`;
    ctx.fillStyle = "rgba(248,250,252,0.75)";
    ctx.fillText(resultLine, WIDTH / 2, 292);

    drawProgressionGrid(ctx, rows, 390, 150);
  } else {
    // Legacy fixed 6-box grid -- unchanged, so already-shared old-format
    // links keep rendering exactly as they do today.
    const marks = data.marks || [];
    const firstCorrect = marks.findIndex((m) => m === 2);
    const won = firstCorrect >= 0;
    const scoreText = won ? `${firstCorrect + 1}/6` : "X/6";
    const resultLine = won
      ? `Solved in ${firstCorrect + 1} guess${firstCorrect + 1 === 1 ? "" : "es"}`
      : "Stumped by today's puzzle";

    ctx.textAlign = "center";
    ctx.fillStyle = "#f8fafc";
    ctx.font = `700 128px "Space Grotesk"`;
    ctx.fillText(scoreText, WIDTH / 2, 258);

    ctx.font = `500 28px "Space Grotesk"`;
    ctx.fillStyle = "rgba(248,250,252,0.75)";
    ctx.fillText(resultLine, WIDTH / 2, 300);

    drawWordleGrid(ctx, marks, 400);
  }

  ctx.font = `500 24px "Space Grotesk"`;
  ctx.fillStyle = rgba(mode.accent, 0.9);
  ctx.fillText(mode.desc, WIDTH / 2, 490);
}

// ---------- connections card ----------

const TIER_HEX = { 1: "#eab308", 2: "#22c55e", 3: "#3b82f6", 4: "#a855f7" };

// Boxes shrink as guess count grows so the whole grid always fits the
// same reserved zone -- a 4-row flawless game and an 8-row nail-biter
// both read cleanly instead of the grid colliding with the text below it.
function drawConnectionsGrid(ctx, rows, zoneCenterY, zoneHeight) {
  const shownRows = rows.slice(0, 8);
  const rowCount = Math.max(1, shownRows.length);
  const ROW_GAP = 8;
  const BOX_GAP = 10;
  const BOX_SIZE = Math.max(16, Math.min(46, Math.floor((zoneHeight - (rowCount - 1) * ROW_GAP) / rowCount)));
  const GRID_WIDTH = 4 * BOX_SIZE + 3 * BOX_GAP;
  const GRID_X = Math.round((WIDTH - GRID_WIDTH) / 2);
  const totalH = rowCount * BOX_SIZE + (rowCount - 1) * ROW_GAP;
  const GRID_Y = Math.round(zoneCenterY - totalH / 2);
  const r = Math.max(4, Math.round(BOX_SIZE * 0.22));

  shownRows.forEach((row, rowIdx) => {
    const y = GRID_Y + rowIdx * (BOX_SIZE + ROW_GAP);
    row.forEach((tier, colIdx) => {
      const x = GRID_X + colIdx * (BOX_SIZE + BOX_GAP);
      roundedRectPath(ctx, x, y, BOX_SIZE, BOX_SIZE, r);
      ctx.fillStyle = TIER_HEX[tier] || "rgba(255,255,255,0.1)";
      ctx.fill();
    });
  });
}

function drawConnectionsCard(ctx, data) {
  const mode = MODE_META.cx;
  const solvedCount = data.won ? 4 : data.solvedCount || 0;
  const scoreText = `${solvedCount}/4`;
  const resultLine = data.won
    ? data.mistakes === 0
      ? "Flawless — zero mistakes"
      : `Solved with ${data.mistakes} mistake${data.mistakes === 1 ? "" : "s"}`
    : "Didn't crack it today";

  drawBackground(ctx, mode.accent);
  drawHeader(ctx, mode, data.gameNum);

  ctx.textAlign = "center";
  ctx.fillStyle = "#f8fafc";
  ctx.font = `700 116px "Space Grotesk"`;
  ctx.fillText(scoreText, WIDTH / 2, 254);

  ctx.font = `500 26px "Space Grotesk"`;
  ctx.fillStyle = "rgba(248,250,252,0.75)";
  ctx.fillText(`${resultLine}  ·  GROUPS`, WIDTH / 2, 294);

  drawConnectionsGrid(ctx, data.rows || [], 392, 156);

  ctx.font = `500 24px "Space Grotesk"`;
  ctx.fillStyle = rgba(mode.accent, 0.95);
  ctx.fillText(mode.desc, WIDTH / 2, 500);

  drawFooterCta(ctx, mode.accent, 528);
}

// 2. The Image Generator
router.get("/api/og/:code.png", ogImageLimiter, async (req, res) => {
  const code = req.params.code.replace(".png", "");
  const data = decodeShareCode(code);
  if (!data) return res.status(404).send("Not found");

  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext("2d");

  if (data.gameType === "cx") {
    drawConnectionsCard(ctx, data);
  } else {
    drawMovieTvCard(ctx, data);
  }

  res.setHeader("Content-Type", "image/png");
  res.setHeader("Cache-Control", "public, max-age=86400");
  canvas.createPNGStream().pipe(res);
});

module.exports = router;
