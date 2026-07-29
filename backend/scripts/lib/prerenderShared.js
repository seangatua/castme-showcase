// scripts/lib/prerenderShared.js — shared plumbing used by both
// generatePrerenderedPages.js (today's 4 pages, run daily) and
// generateArchivePages.js (one static page per historical puzzle number).
// Split out so neither script duplicates the DB pool, HTML shell, sitemap
// builder, or the git commit/push step.
const path = require("path");
const { execSync } = require("child_process");
const { Pool } = require("pg");

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

const REPO_ROOT = path.join(__dirname, "..", "..", "..");
const PUBLIC_DIR = path.join(REPO_ROOT, "frontend", "public");

function run(cmd) {
  return execSync(cmd, { cwd: REPO_ROOT, stdio: "pipe" }).toString().trim();
}

function todayUtcStr() {
  return new Date().toISOString().slice(0, 10);
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// Shared page shell — same boilerplate style as the existing /about,
// /terms, /privacy static pages. `path` is this page's OWN canonical URL
// (e.g. "/movies" or "/movies/123"); `ctaHref` is where the "Play this
// puzzle" button sends the visitor — always back into the live SPA
// (e.g. "/?mode=movies" for today's page, "/?mode=movies&archiveDate=..."
// for an archive page) — these are deliberately two different URLs.
function renderPage({ title, description, accent, heading, body, cta, path, ctaHref }) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}" />
  <link rel="canonical" href="https://castme.wtf${path}" />
  <style>
    body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif;line-height:1.65}
    main{max-width:760px;margin:0 auto;padding:2rem 1.25rem 4rem}
    header{display:flex;justify-content:space-between;gap:1rem;align-items:baseline;margin-bottom:1.25rem}
    a{color:inherit;opacity:.85}
    h2{margin-top:1.75rem}
    ul,ol{padding-left:1.25rem}
    .play-cta{display:inline-block;margin-top:0.5rem;padding:0.85rem 1.5rem;background:${accent};color:#fff;border-radius:999px;text-decoration:none;font-weight:700;opacity:1}
  </style>
  <link rel="stylesheet" href="/site.css" />

  <!-- Google tag (gtag.js) -->
  <script async src="https://www.googletagmanager.com/gtag/js?id=G-RJS7LXHW5W"></script>
  <script>
    window.dataLayer = window.dataLayer || [];
    function gtag(){dataLayer.push(arguments);}
    // Same consent-mode default as the main app (frontend/index.html) --
    // denied until there's a real consent-granting mechanism, so these
    // generated pages don't quietly collect more than the SPA does.
    gtag('consent', 'default', { 'analytics_storage': 'denied' });
    gtag('js', new Date());
    // No send_page_view override here (unlike the SPA's index.html) --
    // every one of these is a real, separate static document a
    // crawler/visitor actually navigates to, so the automatic pageview is
    // correct, not a duplicate the way it would be inside the SPA's own
    // pushState-based navigation.
    gtag('config', 'G-RJS7LXHW5W');
  </script>
</head>
<body>
  <main>
    <header>
      <h1>${escapeHtml(heading)}</h1>
      <a href="/">&larr; CastMe hub</a>
    </header>
    ${body}
    <p><a class="play-cta" href="${ctaHref}">&#9654; ${escapeHtml(cta)}</a></p>
  </main>
</body>
</html>
`;
}

// Commits + pushes a batch of regenerated/new pages so Vercel's git-triggered
// deploy picks them up. This only does anything on a real checkout with a
// git remote configured (i.e. running via the Render Cron Job, not a bare
// local test run) — GIT_PUSH_REMOTE holds a token-authenticated HTTPS URL
// (e.g. https://x-access-token:<token>@github.com/<owner>/<repo>.git)
// since a scheduled job has no interactive/SSH auth available.
function commitAndPush(relativeFilePaths, commitMessage) {
  const quoted = relativeFilePaths.map((p) => `"${p}"`).join(" ");
  const status = run(`git status --porcelain -- ${quoted}`);
  if (!status) {
    console.log("No changes to commit — pages are identical to what's already committed.");
    return;
  }

  // The email here MUST belong to a GitHub account with write access to
  // this repo — Vercel's GitHub integration silently skips auto-deploying
  // any commit whose author email it can't match to a real account (an
  // anti-spoofing measure), so a made-up bot address like
  // castme-bot@castme.wtf commits fine but its push never actually deploys.
  // Required, not defaulted — GIT_AUTHOR_NAME can still be whatever you
  // want since only the email is checked.
  if (!process.env.GIT_AUTHOR_EMAIL) {
    throw new Error("GIT_AUTHOR_EMAIL must be set to a GitHub account with write access to this repo.");
  }
  run(`git config user.email "${process.env.GIT_AUTHOR_EMAIL}"`);
  run(`git config user.name "${process.env.GIT_AUTHOR_NAME || "CastMe Prerender Bot"}"`);
  run(`git add ${quoted}`);
  run(`git commit -m "${commitMessage}"`);
  console.log("Committed.");

  const remote = process.env.GIT_PUSH_REMOTE;
  const branch = process.env.GIT_PUSH_BRANCH || "master";
  if (!remote) {
    console.log("GIT_PUSH_REMOTE not set — committed locally only, did NOT push. Set GIT_PUSH_REMOTE (and optionally GIT_PUSH_BRANCH) to enable auto-deploy.");
    return;
  }

  // This checkout's HEAD can be behind origin/<branch> by the time we get
  // here — this cron isn't the only thing pushing to master, so another
  // push landing between this container's last sync and this push is a
  // real, recurring race, not a hypothetical. Re-sync first: fetch, then
  // rebase our one regen commit on top of whatever's actually current, so
  // a plain fast-forward push succeeds instead of failing outright.
  run(`git fetch "${remote}" "${branch}"`);
  try {
    run(`git rebase FETCH_HEAD`);
  } catch (err) {
    run(`git rebase --abort`);
    throw new Error(
      `Rebase onto ${branch} failed — this is a real conflict (something else touched the same generated files), not just a race. Aborted cleanly. Original error: ${err.message}`
    );
  }

  run(`git push "${remote}" HEAD:${branch}`);
  console.log(`Pushed to ${branch}.`);
}

// Builds sitemap.xml from whatever URL list is handed to it — the daily
// script assembles today's 5 daily pages + 4 evergreen pages + every
// archive URL discovered on disk (see generateArchivePages.js), so this
// function itself has no hardcoded URL list anymore.
function renderSitemap(urls) {
  const entries = urls.map(({ loc, lastmod, changefreq }) => {
    const lastmodTag = lastmod ? `\n    <lastmod>${lastmod}</lastmod>` : "";
    return `  <url>\n    <loc>https://castme.wtf${loc}</loc>${lastmodTag}\n    <changefreq>${changefreq}</changefreq>\n  </url>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.join("\n")}\n</urlset>\n`;
}

module.exports = {
  pool,
  REPO_ROOT,
  PUBLIC_DIR,
  todayUtcStr,
  escapeHtml,
  renderPage,
  commitAndPush,
  renderSitemap,
};
