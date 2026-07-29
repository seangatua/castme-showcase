// scripts/generateArchivePages.js — one static page per HISTORICAL puzzle
// number (e.g. /movies/123), instead of generatePrerenderedPages.js's single
// rolling snapshot per mode. This is what lets the site's indexable content
// actually grow every day instead of staying flat at 4 URLs forever.
//
// SPOILER SAFETY (non-negotiable — see the plan this came from): these pages
// must NEVER reveal a puzzle's answer. No movie/show title, no which-actors-
// share-a-Connections-tier. Every query below is written so that's
// structurally true, not just true by omission — see the comments on each
// query. The premium archive's whole value is that people PLAY it, not read
// the answer off a static SEO page.
//
// VISIBILITY: these pages are crawler/SEO-only entry points, discoverable
// via sitemap.xml and search, and are never linked to from inside the live
// app itself. Their only interactive element is a "Play this puzzle" link
// back into the real SPA, which is subject to the exact same entitlement/
// paywall gating as ever (see App.jsx's archiveDate handling) — nothing
// here bypasses that.
//
// IDEMPOTENCY: the filesystem is the source of truth for "has this
// game_number's page been written" — a file either exists on disk or it
// doesn't, which can't drift from what Vercel actually serves the way a DB
// flag could. Every run:
//   - writes a page for any historical game_number with no existing file
//     (first run: the full backlog; steady-state: ~1 new file/mode/day)
//   - REFRESHES pages from the last REFRESH_WINDOW_DAYS days, since a
//     puzzle's win-rate stat keeps moving as people play it from the
//     archive — older pages are left untouched (stats plateau, and
//     rewriting 380+ files forever for no-op diffs isn't worth it)
//
// Usage:
//   node scripts/generateArchivePages.js             # generate + write + commit/push
//   node scripts/generateArchivePages.js --dry-run    # log only, no writes

require("dotenv").config();
const fs = require("fs");
const path = require("path");
const { isWithinFreeWindow } = require("../lib/dateUtils");
const { pool, REPO_ROOT, PUBLIC_DIR, escapeHtml, renderPage, commitAndPush, todayUtcStr } = require("./lib/prerenderShared");

const DRY_RUN = process.argv.includes("--dry-run");
const REFRESH_WINDOW_DAYS = 30;

function toDateStr(d) {
  return d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10);
}

function pageFilePath(mode, gameNumber) {
  return path.join(PUBLIC_DIR, mode, String(gameNumber), "index.html");
}

// ---------- Movies ----------

async function getMovieGameNumbers() {
  const { rows } = await pool.query(
    `SELECT p.game_number, p.puzzle_date, m.id AS movie_id
     FROM puzzles p JOIN movies m ON m.id = p.movie_id
     WHERE p.puzzle_date < CURRENT_DATE
     ORDER BY p.game_number`
  );
  return rows;
}

// Every query here touches only movie_cast/movies.{year,genres,popularity_score}/
// player_games/archived_player_games — never movies.title. Stats union BOTH
// player_games (this puzzle's original "today" plays) and archived_player_games
// (all its later archive replays, filtered to game_type='movie') so the
// number reflects everyone who's ever played it, not just its first day —
// difficulty_data() only reads player_games, which would undercount an old
// puzzle's real total the same way this script should avoid.
async function getMovieArchiveContent(gameNumber, movieId) {
  const [castRows, metaRows, castPopRows, statRows] = await Promise.all([
    pool.query(`SELECT actor_name FROM movie_cast WHERE movie_id = $1 ORDER BY order_index DESC`, [movieId]),
    pool.query(`SELECT year, genres, popularity_score FROM movies WHERE id = $1`, [movieId]),
    pool.query(
      `SELECT AVG(popularity) AS avg_cast_popularity FROM (
         SELECT afc.popularity, ROW_NUMBER() OVER (ORDER BY mc.order_index) AS rn
         FROM movie_cast mc
         JOIN actor_filmography_cache afc ON afc.tmdb_actor_id = mc.tmdb_actor_id AND afc.popularity IS NOT NULL
         WHERE mc.movie_id = $1
       ) ranked WHERE rn <= 8`,
      [movieId]
    ),
    pool.query(
      `SELECT
         COUNT(*) AS total_players,
         COUNT(*) FILTER (WHERE result = 'win') AS wins,
         ROUND(AVG(attempts) FILTER (WHERE result = 'win'), 2) AS avg_attempts_on_wins,
         COUNT(*) FILTER (WHERE result = 'win' AND attempts = 1) AS first_guess_wins
       FROM (
         SELECT result, attempts FROM player_games WHERE game_number = $1 AND is_hard_mode IS NOT TRUE
         UNION ALL
         SELECT result, attempts FROM archived_player_games WHERE game_number = $1 AND game_type = 'movie'
       ) combined`,
      [gameNumber]
    ),
  ]);

  return {
    castNames: castRows.rows.map((r) => r.actor_name),
    year: metaRows.rows[0]?.year || null,
    genres: metaRows.rows[0]?.genres || null,
    popularityScore: metaRows.rows[0]?.popularity_score || null,
    avgCastPopularity: castPopRows.rows[0]?.avg_cast_popularity || null,
    stats: statRows.rows[0],
  };
}

function buildStatsLine(gameNumber, stats, unit = "guesses") {
  const total = Number(stats.total_players) || 0;
  if (total === 0) return "No plays recorded yet for this puzzle — be the first.";
  const wins = Number(stats.wins) || 0;
  const pct = Math.round((wins / total) * 100);
  const avg = stats.avg_attempts_on_wins != null ? stats.avg_attempts_on_wins : stats.avg_mistakes_on_wins;
  const bonus = stats.first_guess_wins > 0
    ? ` ${stats.first_guess_wins} solved it in one.`
    : stats.perfect_solves > 0
    ? ` ${stats.perfect_solves} solved it with zero mistakes.`
    : "";
  return `${pct}% of players have solved this puzzle so far${avg != null ? `, averaging ${avg} ${unit}` : ""}.${bonus}`;
}

function buildMovieArchiveBody({ gameNumber, castNames, year, genres, popularityScore, avgCastPopularity, stats }) {
  const castList = castNames.map(escapeHtml).join(", ") || "unrevealed";
  const decade = year ? `${Math.floor(year / 10) * 10}s` : null;
  const genre = genres ? genres.split(",")[0].trim().toLowerCase() : null;
  const article = genre && /^[aeiou]/.test(genre) ? "An" : "A";
  const eraLine = decade
    ? `${article} ${genre ? genre + " " : ""}pick from the ${decade}.`
    : "";
  const starPowerLine = avgCastPopularity && popularityScore && Number(avgCastPopularity) > Number(popularityScore) * 3
    ? "This one's cast skews far more recognizable than the film itself trends — a good pick for star-spotting."
    : "";

  return `
    <p>Puzzle #${gameNumber}'s revealed cast, in reveal order: <strong>${castList}</strong>.</p>
    <p>${buildStatsLine(gameNumber, stats)}</p>
    ${eraLine ? `<p>${eraLine}</p>` : ""}
    ${starPowerLine ? `<p>${starPowerLine}</p>` : ""}
    <h2>How it works</h2>
    <ol>
      <li>Look at the revealed cast member.</li>
      <li>Type a movie title you believe matches, and submit your guess.</li>
      <li>Each wrong guess reveals another cast member — six tries per day.</li>
      <li>Don't recognize anyone yet? Skip with a blank guess to reveal the next cast member without spending a real guess.</li>
    </ol>`;
}

// ---------- TV Shows ----------

async function getTvGameNumbers() {
  const { rows } = await pool.query(
    `SELECT p.game_number, p.puzzle_date, s.id AS show_id
     FROM tv_puzzles p JOIN tv_shows s ON s.id = p.show_id
     WHERE p.puzzle_date < CURRENT_DATE
     ORDER BY p.game_number`
  );
  return rows;
}

// Same shape as movies, against tv_show_cast/tv_shows/tv_player_games —
// no is_hard_mode filter (TV Shows has no Hard Mode, same as the live game).
async function getTvArchiveContent(gameNumber, showId) {
  const [castRows, metaRows, castPopRows, statRows] = await Promise.all([
    pool.query(`SELECT actor_name FROM tv_show_cast WHERE show_id = $1 ORDER BY order_index DESC`, [showId]),
    pool.query(`SELECT year, popularity_score FROM tv_shows WHERE id = $1`, [showId]),
    pool.query(
      `SELECT AVG(popularity) AS avg_cast_popularity FROM (
         SELECT afc.popularity, ROW_NUMBER() OVER (ORDER BY tc.order_index) AS rn
         FROM tv_show_cast tc
         JOIN actor_filmography_cache afc ON afc.tmdb_actor_id = tc.tmdb_actor_id AND afc.popularity IS NOT NULL
         WHERE tc.show_id = $1
       ) ranked WHERE rn <= 8`,
      [showId]
    ),
    pool.query(
      `SELECT
         COUNT(*) AS total_players,
         COUNT(*) FILTER (WHERE result = 'win') AS wins,
         ROUND(AVG(attempts) FILTER (WHERE result = 'win'), 2) AS avg_attempts_on_wins,
         COUNT(*) FILTER (WHERE result = 'win' AND attempts = 1) AS first_guess_wins
       FROM (
         SELECT result, attempts FROM tv_player_games WHERE game_number = $1
         UNION ALL
         SELECT result, attempts FROM archived_player_games WHERE game_number = $1 AND game_type = 'tv'
       ) combined`,
      [gameNumber]
    ),
  ]);

  return {
    castNames: castRows.rows.map((r) => r.actor_name),
    year: metaRows.rows[0]?.year || null,
    popularityScore: metaRows.rows[0]?.popularity_score || null,
    avgCastPopularity: castPopRows.rows[0]?.avg_cast_popularity || null,
    stats: statRows.rows[0],
  };
}

function buildTvArchiveBody({ gameNumber, castNames, year, stats }) {
  const castList = castNames.map(escapeHtml).join(", ") || "unrevealed";
  const decade = year ? `${Math.floor(year / 10) * 10}s` : null;

  return `
    <p>Puzzle #${gameNumber}'s cast, revealed in order: <strong>${castList}</strong>.</p>
    <p>${buildStatsLine(gameNumber, stats)}</p>
    ${decade ? `<p>First aired sometime in the ${decade}.</p>` : ""}
    <h2>How it works</h2>
    <ol>
      <li>A cast member appears — no name, no character, just the face.</li>
      <li>Submit the show you think they're from.</li>
      <li>Miss, and another actor joins the lineup — six chances before the answer's revealed.</li>
      <li>Blank on a face? Send a blank guess to bring on the next cast member without using a real attempt.</li>
    </ol>`;
}

// ---------- Connections ----------

async function getConnectionsGameNumbers() {
  const { rows } = await pool.query(
    `SELECT game_number, puzzle_date, game_type FROM connections_puzzles WHERE puzzle_date < CURRENT_DATE ORDER BY game_number`
  );
  return rows;
}

// MUST NEVER touch connections_puzzle_movies or connections_puzzle_actors —
// those two tables ARE the tier-to-actor answer mapping. This only ever
// reads connections_player_games/connections_archived_player_games, keyed
// by game_number, and connections_puzzles.game_type (already public UI
// chrome: "today is a TV day").
async function getConnectionsArchiveContent(gameNumber) {
  const { rows } = await pool.query(
    `SELECT
       COUNT(*) AS total_players,
       COUNT(*) FILTER (WHERE result = 'win') AS wins,
       ROUND(AVG(mistakes) FILTER (WHERE result = 'win'), 2) AS avg_mistakes_on_wins,
       COUNT(*) FILTER (WHERE result = 'win' AND mistakes = 0) AS perfect_solves
     FROM (
       SELECT result, mistakes FROM connections_player_games WHERE game_number = $1
       UNION ALL
       SELECT result, mistakes FROM connections_archived_player_games WHERE game_number = $1
     ) combined`,
    [gameNumber]
  );
  return { stats: rows[0] };
}

function buildConnectionsArchiveBody({ gameNumber, gameType, stats }) {
  const kind = gameType === "tv" ? "TV Shows" : "Movies";
  return `
    <p><strong>Puzzle #${gameNumber} is a ${kind} day</strong> — every actor shown shares a credit with 3 others from the same ${kind === "TV Shows" ? "show" : "movie"}.</p>
    <p>${buildStatsLine(gameNumber, stats, "mistakes")}</p>
    <p>Each of the 4 groups sits at a different difficulty tier — yellow (easiest) through purple (hardest).</p>
    <h2>How it works</h2>
    <ol>
      <li>Tap 4 actors you think all shared a movie or show, then submit.</li>
      <li>You get 4 mistakes — a wrong guess counts against you.</li>
      <li>Wrong guesses stay selected, so you can tweak and resubmit.</li>
      <li>Shuffle or deselect anytime, free of charge.</li>
    </ol>`;
}

// ---------- Six Degrees (v1: copy-only, no stats query — see plan) ----------

async function getSixDegreesGameNumbers() {
  const { rows } = await pool.query(
    `SELECT game_number, puzzle_date, start_actor_name, end_actor_name
     FROM six_degrees_puzzles WHERE puzzle_date < CURRENT_DATE ORDER BY game_number`
  );
  return rows;
}

function buildSixDegreesArchiveBody({ gameNumber, startActorName, endActorName }) {
  return `
    <p>Puzzle #${gameNumber}: connect <strong>${escapeHtml(startActorName)}</strong> to <strong>${escapeHtml(endActorName)}</strong> through a chain of shared films.</p>
    <h2>How it works</h2>
    <ol>
      <li>Name a film your current actor was in, then pick a costar to link to next.</li>
      <li>Repeat, hopping actor to actor through shared films, until you reach the target.</li>
      <li>No limit and no losing — take as many tries as you need.</li>
      <li>Once connected, you're graded on Efficiency (links vs. the shortest possible path) and Obscurity (how deep-cut your links were).</li>
    </ol>`;
}

// ---------- mode config + generic driver ----------

const MODE_CONFIG = {
  movies: {
    accent: "#6366f1",
    heading: "CastMe Movies",
    ctaMode: "movies",
    titleLabel: "Movies",
    getGameNumbers: getMovieGameNumbers,
    buildBody: async (row) => {
      const content = await getMovieArchiveContent(row.game_number, row.movie_id);
      return buildMovieArchiveBody({ gameNumber: row.game_number, ...content });
    },
  },
  tvshows: {
    accent: "#14b8a6",
    heading: "CastMe TV Shows",
    ctaMode: "tv",
    titleLabel: "TV Shows",
    getGameNumbers: getTvGameNumbers,
    buildBody: async (row) => {
      const content = await getTvArchiveContent(row.game_number, row.show_id);
      return buildTvArchiveBody({ gameNumber: row.game_number, ...content });
    },
  },
  connections: {
    accent: "#a855f7",
    heading: "CastMe Connections",
    ctaMode: "connections",
    titleLabel: "Connections",
    getGameNumbers: getConnectionsGameNumbers,
    buildBody: async (row) => {
      const content = await getConnectionsArchiveContent(row.game_number);
      return buildConnectionsArchiveBody({ gameNumber: row.game_number, gameType: row.game_type, ...content });
    },
  },
  "six-degrees": {
    accent: "#8f3b23",
    heading: "CastMe Six Degrees",
    ctaMode: "sixdegrees",
    titleLabel: "Six Degrees",
    getGameNumbers: getSixDegreesGameNumbers,
    buildBody: async (row) =>
      buildSixDegreesArchiveBody({
        gameNumber: row.game_number,
        startActorName: row.start_actor_name,
        endActorName: row.end_actor_name,
      }),
  },
};

async function generateArchivesForMode({ mode, dryRun = DRY_RUN }) {
  const config = MODE_CONFIG[mode];
  if (!config) throw new Error(`Unknown mode: ${mode}`);

  const rows = await config.getGameNumbers();
  const refreshCutoff = new Date();
  refreshCutoff.setUTCHours(0, 0, 0, 0);
  refreshCutoff.setUTCDate(refreshCutoff.getUTCDate() - REFRESH_WINDOW_DAYS);

  const written = [];
  const urls = [];
  let count = 0;

  for (const row of rows) {
    const dateStr = toDateStr(row.puzzle_date);
    const gameNumber = row.game_number;
    const filePath = pageFilePath(mode, gameNumber);
    const exists = fs.existsSync(filePath);
    const withinRefreshWindow = new Date(dateStr + "T00:00:00Z") >= refreshCutoff;

    // Every page discovered gets a sitemap entry regardless of whether we
    // rewrite it this run — the sitemap always reflects the FULL archive.
    urls.push({ loc: `/${mode}/${gameNumber}`, changefreq: "monthly" });

    if (exists && !withinRefreshWindow) continue; // immutable past its refresh window

    const free = isWithinFreeWindow(dateStr);
    const ctaHref = `/?mode=${config.ctaMode}&archiveDate=${dateStr}`;
    const body = await config.buildBody(row);
    const closing = free
      ? `<p>This puzzle is free to play right now.</p>`
      : `<p>This puzzle is part of the CastMe Premium archive.</p>`;

    const html = renderPage({
      title: `CastMe ${config.titleLabel} #${gameNumber} Archive`,
      description: `Revisit CastMe ${config.titleLabel} puzzle #${gameNumber} from the archive.`,
      accent: config.accent,
      heading: `${config.heading} — Archive #${gameNumber}`,
      path: `/${mode}/${gameNumber}`,
      ctaHref,
      cta: `Play puzzle #${gameNumber}`,
      body: body + closing,
    });

    count += 1;
    if (dryRun) {
      console.log(`[dry run] would write ${filePath} (${html.length} bytes)${exists ? " [refresh]" : " [new]"}`);
    } else {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, html, "utf8");
      written.push(path.relative(REPO_ROOT, filePath));
      if (count % 50 === 0) console.log(`[${mode}] ${count} pages written so far...`);
    }
  }

  console.log(`[${mode}] ${dryRun ? "would write" : "wrote"} ${count} page(s) out of ${rows.length} historical puzzles.`);
  return { written, urls };
}

module.exports = { generateArchivesForMode, MODE_CONFIG, REFRESH_WINDOW_DAYS };

if (require.main === module) {
  (async () => {
    const allWritten = [];
    for (const mode of Object.keys(MODE_CONFIG)) {
      const { written } = await generateArchivesForMode({ mode, dryRun: DRY_RUN });
      allWritten.push(...written);
    }
    console.log(`Done. ${DRY_RUN ? "Would write" : "Wrote"} ${allWritten.length} archive file(s) total.`);
    if (!DRY_RUN && allWritten.length) {
      commitAndPush(allWritten, `Backfill/refresh archive pages (${todayUtcStr()})`);
    }
    await pool.end();
  })().catch((err) => {
    console.error("Error generating archive pages:", err);
    process.exit(1);
  });
}
