// generatePrerenderedPages.js
//
// Generates real, spoiler-safe, per-day static HTML for /movies, /tvshows,
// /connections, /six-degrees so a crawler that doesn't wait for client-side
// JS (AdSense's review crawler chief among them) still sees genuine content
// on the raw HTML response, instead of the empty <div id="root"> a pure
// React SPA would otherwise return. Real users never see this file directly
// during normal navigation — the hub's game cards use client-side routing
// (pushState, no network request) and always show the live interactive
// app. This static snapshot is only ever reached by a FRESH request to one
// of those 4 paths (a crawler, a shared link, or a direct/bookmarked
// visit), per the rewrite rules in frontend/vercel.json.
//
// Also regenerates the historical archive pages (see generateArchivePages.js
// — one static page per past puzzle number, e.g. /movies/123) and the full
// sitemap.xml, then does ONE combined git commit+push covering today's
// pages, any new/refreshed archive pages, and the sitemap.
//
// Run daily, after that day's puzzles are seeded (see the Render Cron Job
// setup in the plan this script came from). Commits + pushes its output;
// Vercel's existing git-triggered auto-deploy picks up the change.
//
// Usage:
//   node scripts/generatePrerenderedPages.js            # generate + write files
//   node scripts/generatePrerenderedPages.js --dry-run   # log only, no writes

require("dotenv").config();
const fs = require("fs");
const path = require("path");
const { pool, REPO_ROOT, PUBLIC_DIR, todayUtcStr, escapeHtml, renderPage, commitAndPush, renderSitemap } = require("./lib/prerenderShared");
const { generateArchivesForMode, MODE_CONFIG } = require("./generateArchivePages");

const DRY_RUN = process.argv.includes("--dry-run");

async function getMovieContent() {
  const dateStr = todayUtcStr();
  const { rows } = await pool.query(
    `SELECT p.game_number, m.id AS movie_id
     FROM puzzles p JOIN movies m ON m.id = p.movie_id
     WHERE p.puzzle_date = $1::date`,
    [dateStr]
  );
  if (!rows.length) return null;
  const { game_number, movie_id } = rows[0];
  // Reveal order in the live game is reversed (least-billed/most-obscure
  // cast member shown first) — see App.jsx's `[...puzzle.actors].reverse()`.
  // Matching that here means the LAST row by order_index ascending.
  const { rows: castRows } = await pool.query(
    `SELECT actor_name FROM movie_cast WHERE movie_id = $1 ORDER BY order_index DESC LIMIT 1`,
    [movie_id]
  );
  const firstActor = castRows[0]?.actor_name || null;
  return { gameNumber: game_number, firstActor };
}

async function getTvContent() {
  const dateStr = todayUtcStr();
  const { rows } = await pool.query(
    `SELECT p.game_number, s.id AS show_id
     FROM tv_puzzles p JOIN tv_shows s ON s.id = p.show_id
     WHERE p.puzzle_date = $1::date`,
    [dateStr]
  );
  if (!rows.length) return null;
  const { game_number, show_id } = rows[0];
  const { rows: castRows } = await pool.query(
    `SELECT actor_name FROM tv_show_cast WHERE show_id = $1 ORDER BY order_index DESC LIMIT 1`,
    [show_id]
  );
  const firstActor = castRows[0]?.actor_name || null;
  return { gameNumber: game_number, firstActor };
}

async function getConnectionsContent() {
  const dateStr = todayUtcStr();
  const { rows } = await pool.query(
    `SELECT game_number, game_type FROM connections_puzzles WHERE puzzle_date = $1::date`,
    [dateStr]
  );
  if (!rows.length) return null;
  return { gameNumber: rows[0].game_number, gameType: rows[0].game_type };
}

async function getSixDegreesContent() {
  const dateStr = todayUtcStr();
  const { rows } = await pool.query(
    `SELECT game_number, start_actor_name, end_actor_name
     FROM six_degrees_puzzles WHERE puzzle_date = $1::date`,
    [dateStr]
  );
  if (!rows.length) return null;
  return { gameNumber: rows[0].game_number, startActorName: rows[0].start_actor_name, endActorName: rows[0].end_actor_name };
}

async function main() {
  const movie = await getMovieContent();
  const tv = await getTvContent();
  const connections = await getConnectionsContent();
  const sixDegrees = await getSixDegreesContent();

  const pages = [];

  if (movie) {
    const opener = movie.firstActor
      ? `Today's puzzle (#${movie.gameNumber}) starts with <strong>${escapeHtml(movie.firstActor)}</strong> — the first cast member revealed. Six guesses to name the film, with a new cast member shown after every miss.`
      : `Today's puzzle (#${movie.gameNumber}) is live now — six guesses to name the film from its cast, one revealed actor at a time.`;
    pages.push({
      dir: "movies",
      html: renderPage({
        title: `CastMe Movies #${movie.gameNumber} – Daily Movie Cast Guessing Game`,
        description: `Guess the movie from its cast, one revealed actor at a time. Today's CastMe Movies puzzle #${movie.gameNumber} is live now.`,
        accent: "#6366f1",
        heading: "CastMe Movies",
        path: "/movies",
        ctaHref: "/?mode=movies",
        cta: "Play today's Movies puzzle",
        body: `
    <p><strong>CastMe Movies</strong> is a daily movie-guessing game where you identify a film from its cast alone — think Wordle, but with actors instead of letters. ${opener}</p>
    <h2>How it works</h2>
    <ol>
      <li>Look at the revealed cast member.</li>
      <li>Type a movie title you believe matches, and submit your guess.</li>
      <li>Each wrong guess reveals another cast member — six tries per day (three in Hard Mode).</li>
      <li>Don't recognize anyone yet? Skip with a blank guess to reveal the next cast member without spending a real guess.</li>
    </ol>
    <p>Today's puzzle — and the past two days of the archive — are free for everyone. CastMe Premium unlocks the full archive across Movies, TV Shows, and Connections, Hard Mode, Bot Replay, and deeper stats.</p>`,
      }),
    });
  }

  if (tv) {
    const opener = tv.firstActor
      ? `First up in puzzle #${tv.gameNumber}: <strong>${escapeHtml(tv.firstActor)}</strong>. A new face joins the lineup with every wrong guess.`
      : `Puzzle #${tv.gameNumber} is live now — start naming faces to find the show.`;
    pages.push({
      dir: "tvshows",
      html: renderPage({
        title: `CastMe TV Shows #${tv.gameNumber} – Daily TV Cast Guessing Game`,
        description: `Guess the TV show from its cast, one revealed actor at a time. Today's CastMe TV Shows puzzle #${tv.gameNumber} is live now.`,
        accent: "#14b8a6",
        heading: "CastMe TV Shows",
        path: "/tvshows",
        ctaHref: "/?mode=tv",
        cta: "Play today's TV Shows puzzle",
        body: `
    <p><strong>CastMe TV Shows</strong> puts an actor's face in front of you and asks one question: what series is this from? Television casts tend to be bigger and more revolving-door than a two-hour film's — guest stars, ensemble leads, and years of recurring characters are all fair game. ${opener}</p>
    <h2>How it works</h2>
    <ol>
      <li>A cast member appears on screen — no name, no character, just the face.</li>
      <li>Submit the show you think they're from.</li>
      <li>Miss, and the next actor joins the lineup — six chances before the answer's revealed.</li>
      <li>Blank on a face? Send a blank guess to bring on the next cast member without using up a real attempt.</li>
    </ol>
    <p>Today's puzzle — and the past two days of the archive — are free to play. Premium unlocks the full TV Shows archive alongside Movies and Connections, plus Bot Replay and deeper stats.</p>`,
      }),
    });
  }

  if (connections) {
    const kind = connections.gameType === "tv" ? "TV Shows" : "Movies";
    pages.push({
      dir: "connections",
      html: renderPage({
        title: `CastMe Connections #${connections.gameNumber} – Daily Actor Grouping Puzzle`,
        description: `Group 16 actors into 4 sets of 4 by the movie or show they shared. Today's CastMe Connections puzzle #${connections.gameNumber} is a ${kind} day.`,
        accent: "#a855f7",
        heading: "CastMe Connections",
        path: "/connections",
        ctaHref: "/?mode=connections",
        cta: "Play today's Connections puzzle",
        body: `
    <p><strong>CastMe Connections</strong> is a daily grouping puzzle: 16 actors appear on a grid, and your job is to sort them into 4 groups of 4 based on a movie or TV show they all appeared in together. <strong>Today's puzzle (#${connections.gameNumber}) is a ${kind} day</strong> — every actor shown shares a credit with 3 others from the same ${kind === "TV Shows" ? "show" : "movie"}.</p>
    <h2>How it works</h2>
    <ol>
      <li>Tap 4 actors you think all shared a movie or show, then submit.</li>
      <li>You get 4 mistakes — a wrong guess counts against you.</li>
      <li>Wrong guesses stay selected, so you can tweak and resubmit. Repeating the exact same wrong 4 twice won't cost another mistake.</li>
      <li>Shuffle or deselect anytime, free of charge.</li>
    </ol>
    <p>Each of the 4 groups sits at a different difficulty tier — yellow (easiest) through purple (hardest) — revealed as you solve them. Today's puzzle — and the past two days of the archive — are free for everyone.</p>`,
      }),
    });
  }

  if (sixDegrees) {
    pages.push({
      dir: "six-degrees",
      html: renderPage({
        title: `CastMe Six Degrees #${sixDegrees.gameNumber} – Connect Two Actors`,
        description: `Connect ${sixDegrees.startActorName} to ${sixDegrees.endActorName} through a chain of shared films. Today's Six Degrees puzzle #${sixDegrees.gameNumber} is live now.`,
        accent: "#8f3b23",
        heading: "CastMe Six Degrees",
        path: "/six-degrees",
        ctaHref: "/?mode=sixdegrees",
        cta: "Play today's Six Degrees puzzle",
        body: `
    <p><strong>CastMe Six Degrees</strong> is a daily connections challenge: start with one actor, land on another, and find a chain of shared films between them. Today's puzzle (#${sixDegrees.gameNumber}) asks you to connect <strong>${escapeHtml(sixDegrees.startActorName)}</strong> to <strong>${escapeHtml(sixDegrees.endActorName)}</strong>.</p>
    <h2>How it works</h2>
    <ol>
      <li>Name a film your current actor was in, then pick a costar to link to next.</li>
      <li>Repeat, hopping from actor to actor through shared films, until you reach the target.</li>
      <li>No limit and no losing — take as many tries as you need, you'll always get there eventually.</li>
      <li>Once connected, you're graded on Efficiency (links vs. the shortest possible path) and Obscurity (how deep-cut your links were).</li>
    </ol>
    <p>Six Degrees is currently in early access while we decide whether it belongs on the main hub for everyone.</p>`,
      }),
    });
  }

  const writtenRelativePaths = [];
  for (const page of pages) {
    const dir = path.join(PUBLIC_DIR, page.dir);
    const filePath = path.join(dir, "index.html");
    if (DRY_RUN) {
      console.log(`[dry run] would write ${filePath} (${page.html.length} bytes)`);
      continue;
    }
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(filePath, page.html, "utf8");
    console.log(`Wrote ${filePath}`);
    writtenRelativePaths.push(path.relative(REPO_ROOT, filePath));
  }

  // Historical archive pages — new puzzles that just turned historical, plus
  // the rolling 30-day refresh window. See generateArchivePages.js.
  const allArchiveUrls = [];
  for (const mode of Object.keys(MODE_CONFIG)) {
    const { written, urls } = await generateArchivesForMode({ mode, dryRun: DRY_RUN });
    writtenRelativePaths.push(...written);
    allArchiveUrls.push(...urls);
  }

  const dateStr = todayUtcStr();
  const sitemapXml = renderSitemap([
    { loc: "/", lastmod: dateStr, changefreq: "daily" },
    { loc: "/movies", lastmod: dateStr, changefreq: "daily" },
    { loc: "/tvshows", lastmod: dateStr, changefreq: "daily" },
    { loc: "/connections", lastmod: dateStr, changefreq: "daily" },
    { loc: "/six-degrees", lastmod: dateStr, changefreq: "daily" },
    { loc: "/about", changefreq: "monthly" },
    { loc: "/privacy", changefreq: "monthly" },
    { loc: "/terms", changefreq: "monthly" },
    { loc: "/devlog", changefreq: "monthly" },
    ...allArchiveUrls,
  ]);
  const sitemapPath = path.join(PUBLIC_DIR, "sitemap.xml");
  if (DRY_RUN) {
    console.log(`[dry run] would write ${sitemapPath} (${sitemapXml.length} bytes, ${allArchiveUrls.length} archive URLs)`);
  } else {
    fs.writeFileSync(sitemapPath, sitemapXml, "utf8");
    console.log(`Wrote ${sitemapPath} (${allArchiveUrls.length} archive URLs)`);
    writtenRelativePaths.push(path.relative(REPO_ROOT, sitemapPath));
  }

  console.log(`Done. ${DRY_RUN ? "Would generate" : "Generated"} ${pages.length} of 4 today-pages, plus archive/sitemap updates.`);

  if (!DRY_RUN && writtenRelativePaths.length) {
    commitAndPush(writtenRelativePaths, `Regenerate prerendered pages for ${dateStr}`);
  }

  await pool.end();
}

main().catch((err) => {
  console.error("Error generating prerendered pages:", err);
  process.exit(1);
});
