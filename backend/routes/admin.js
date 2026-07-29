// routes/admin.js — every /api/admin/* route, regardless of which game
// type it previews, gated by requireAdmin.
const express = require("express");
const { Pool } = require("pg");
const dns = require("dns");
const supabase = require("../lib/supabaseClient");
const requireAdmin = require("../lib/requireAdmin");
const { generatePuzzleForDate } = require("../lib/sixDegreesPuzzleGenerator");

const router = express.Router();

// Six Degrees puzzle generation runs real bidirectional BFS queries built
// on raw SQL (DISTINCT ON, UNION) that don't map cleanly onto Supabase's
// query builder -- lib/sixDegreesPuzzleGenerator.js (shared with
// scripts/seedSixDegreesPuzzles.js) expects a pg Pool, unlike every other
// route here which goes through the Supabase client. Lazily created and
// reused across requests (a module-level singleton, not one per request)
// so this doesn't leak connections.
//
// Supabase's pooler hostname resolves to both an A and AAAA record.
// index.js already sets dns.setDefaultResultOrder("ipv4first") process-wide,
// but that turned out not to be enough on Render specifically -- Node's
// Happy Eyeballs (autoSelectFamily) still raced the IPv6 address and Render
// has no outbound IPv6 route at all, so that race always lost with
// ENETUNREACH instead of falling back to the IPv4 attempt. dns.resolve4()
// only ever asks for the A record in the first place -- there's no IPv6
// address for anything to race against -- and overriding just `host` on top
// of `connectionString` still lets pg parse user/password/database/port
// from the URL normally.
let sixDegreesPgPool = null;
async function getSixDegreesPgPool() {
  if (sixDegreesPgPool) return sixDegreesPgPool;
  const { hostname } = new URL(process.env.DATABASE_URL);
  const [ipv4] = await dns.promises.resolve4(hostname);
  sixDegreesPgPool = new Pool({ connectionString: process.env.DATABASE_URL, host: ipv4 });
  return sixDegreesPgPool;
}

// This Supabase project's API caps every request at 20,000 rows regardless
// of a higher .limit()/.range() — confirmed empirically (requesting 100,000
// still returns exactly 20,000). A single-shot query silently truncates to
// the most recent 20,000 rows (since results are ordered newest-first),
// quietly dropping everything older — which is exactly what was corrupting
// the analytics dashboard's monthly DAU summary (older days/months in the
// window went missing with zero indication). Page through with .range() in
// chunks safely under that cap (so a partial page is an unambiguous
// end-of-data signal) until either the data runs out or maxRows is hit.
async function fetchAllEvents(sinceISO, maxRows = 200000) {
  const CHUNK = 10000;
  let offset = 0;
  let all = [];
  while (all.length < maxRows) {
    const { data, error } = await supabase
      .from("events")
      .select("anon_id, created_at, event_type, game_number, meta")
      .gte("created_at", sinceISO)
      .order("created_at", { ascending: false })
      .range(offset, offset + CHUNK - 1);
    if (error) throw error;
    all = all.concat(data);
    if (data.length < CHUNK) break;
    offset += CHUNK;
  }
  return all.slice(0, maxRows);
}

router.get("/api/admin/events", requireAdmin, async (req, res) => {
  try {
    const days = parseInt(req.query.days || "14", 10);
    const now = new Date();
    const since = new Date(now);
    since.setDate(now.getDate() - days);

    const events = await fetchAllEvents(since.toISOString(), 200000);
    return res.json({ events });
  } catch (err) {
    console.error("Error in /api/admin/events:", err);
    return res.status(500).json({ error: "Failed to fetch events" });
  }
});

// ---------- /api/admin/puzzles ----------
router.get("/api/admin/puzzles", requireAdmin, async (req, res) => {
  try {
    const { data, error } = await supabase
      .from("puzzles")
      .select(
        `
        game_number,
        puzzle_date,
        movies (
          title,
          year
        )
      `
      )
      .order("game_number", { ascending: true });

    if (error) {
      console.error("Supabase error in /api/admin/puzzles:", error);
      return res.status(500).json({ error: "Failed to fetch puzzles" });
    }

    const puzzles = (data || []).map((p) => ({
      gameNumber: p.game_number,
      date: p.puzzle_date,
      title: p.movies?.title || null,
      year: p.movies?.year || null,
    }));

    return res.json({ puzzles });
  } catch (err) {
    console.error("Error in /api/admin/puzzles:", err);
    return res.status(500).json({ error: "Unexpected server error" });
  }
});

// Admin-only: preview any TV puzzle by date or gameNumber
router.get("/api/admin/tv/puzzle", requireAdmin, async (req, res) => {
  try {
    const date = (req.query.date || "").trim();
    const gameNumber = Number.parseInt(req.query.gameNumber, 10);

    if (!date && !Number.isFinite(gameNumber)) {
      return res.status(400).json({ error: "Provide ?date=YYYY-MM-DD or ?gameNumber=N" });
    }

    let query = supabase
      .from("tv_puzzles")
      .select(`
        id,
        game_number,
        puzzle_date,
        show_id,
        tv_shows (
          id,
          title,
          year,
          poster_url,
          number_of_seasons,
          number_of_episodes
        )
      `)
      .limit(1);

    query = date ? query.eq("puzzle_date", date) : query.eq("game_number", gameNumber);

    const { data: puzzleData, error: puzzleError } = await query.single();
    if (puzzleError) return res.status(500).json({ error: "Failed to load TV puzzle" });
    if (!puzzleData) return res.status(404).json({ error: "TV puzzle not found" });

    const { data: castData, error: castError } = await supabase
      .from("tv_show_cast")
      .select("actor_name, character_name, order_index, profile_url")
      .eq("show_id", puzzleData.show_id)
      .order("order_index", { ascending: true });

    if (castError) return res.status(500).json({ error: "Failed to load cast" });

    const actors = (castData || []).map((c) => ({
      name: c.actor_name,
      characterName: c.character_name,
      orderIndex: c.order_index,
      profileUrl: c.profile_url,
    }));

    return res.json({
      gameNumber: puzzleData.game_number,
      date: puzzleData.puzzle_date,
      movie: {
        id: puzzleData.tv_shows.id,
        title: puzzleData.tv_shows.title,
        year: puzzleData.tv_shows.year,
        posterUrl: puzzleData.tv_shows.poster_url,
      },
      actors,
    });
  } catch (err) {
    return res.status(500).json({ error: "Unexpected server error" });
  }
});

// Admin-only: preview any puzzle by date or gameNumber
router.get("/api/admin/puzzle", requireAdmin, async (req, res) => {
  try {
    const date = (req.query.date || "").trim(); // YYYY-MM-DD
    const gameNumber = Number.parseInt(req.query.gameNumber, 10);

    if (!date && !Number.isFinite(gameNumber)) {
      return res.status(400).json({ error: "Provide ?date=YYYY-MM-DD or ?gameNumber=N" });
    }

    let query = supabase
      .from("puzzles")
      .select(`
        id,
        game_number,
        puzzle_date,
        movie_id,
        movies (
          id,
          title,
          year,
          poster_url
        )
      `)
      .limit(1);

    query = date ? query.eq("puzzle_date", date) : query.eq("game_number", gameNumber);

    const { data: puzzleData, error: puzzleError } = await query.single();
    if (puzzleError) return res.status(500).json({ error: "Failed to load puzzle" });
    if (!puzzleData) return res.status(404).json({ error: "Puzzle not found" });

    const { data: castData, error: castError } = await supabase
      .from("movie_cast")
      .select("actor_name, character_name, order_index, profile_url")
      .eq("movie_id", puzzleData.movie_id)
      .order("order_index", { ascending: true });

    if (castError) return res.status(500).json({ error: "Failed to load cast" });

    const actors = (castData || []).map((c) => ({
      name: c.actor_name,
      characterName: c.character_name,
      orderIndex: c.order_index,
      profileUrl: c.profile_url,
    }));

    return res.json({
      gameNumber: puzzleData.game_number,
      date: puzzleData.puzzle_date,
      movie: {
        id: puzzleData.movies.id,
        title: puzzleData.movies.title,
        year: puzzleData.movies.year,
        posterUrl: puzzleData.movies.poster_url,
      },
      actors,
    });
  } catch (err) {
    return res.status(500).json({ error: "Unexpected server error" });
  }
});

// GET /api/admin/connections/puzzle — dev/admin preview of a Connections
// puzzle by date or game number, bypassing the future-date guard and
// archive gating on the public route. Unlike the public route, this DOES
// include tier/movie info per actor — it's admin-key gated and exists so
// the preview UI can offer "simulate correct/force win" style controls
// without needing a real solve, same as the movie/TV admin preview already
// exposing the full answer.
router.get("/api/admin/connections/puzzle", requireAdmin, async (req, res) => {
  try {
    const date = (req.query.date || "").trim();
    const gameNumber = Number.parseInt(req.query.gameNumber, 10);

    if (!date && !Number.isFinite(gameNumber)) {
      return res.status(400).json({ error: "Provide ?date=YYYY-MM-DD or ?gameNumber=N" });
    }

    let query = supabase.from("connections_puzzles").select("id, game_number, puzzle_date, game_type").limit(1);
    query = date ? query.eq("puzzle_date", date) : query.eq("game_number", gameNumber);

    const { data: puzzleData, error: puzzleError } = await query.single();
    if (puzzleError || !puzzleData) return res.status(404).json({ error: "Puzzle not found" });

    const { data: actorRows, error: actorError } = await supabase
      .from("connections_puzzle_actors")
      .select("tmdb_actor_id, actor_name, character_name, profile_url, tier, movie_id, tv_show_id")
      .eq("connections_puzzle_id", puzzleData.id);

    if (actorError) return res.status(500).json({ error: "Failed to load puzzle" });

    const contentId = (a) => a.movie_id ?? a.tv_show_id;
    const contentIds = [...new Set((actorRows || []).map(contentId))];
    const table = puzzleData.game_type === "tv" ? "tv_shows" : "movies";
    const { data: contentRows, error: contentError } = await supabase
      .from(table)
      .select("id, title, year, poster_url")
      .in("id", contentIds);

    if (contentError) return res.status(500).json({ error: "Failed to load puzzle" });

    const contentById = Object.fromEntries((contentRows || []).map((m) => [m.id, m]));

    const actors = (actorRows || []).map((a) => {
      const cid = contentId(a);
      const content = contentById[cid];
      return {
        tmdbActorId: a.tmdb_actor_id,
        name: a.actor_name,
        characterName: a.character_name,
        profileUrl: a.profile_url,
        tier: a.tier,
        movieId: cid,
        movieTitle: content?.title || null,
        movieYear: content?.year || null,
        posterUrl: content?.poster_url || null,
      };
    });

    return res.json({
      gameNumber: puzzleData.game_number,
      date: puzzleData.puzzle_date,
      gameType: puzzleData.game_type,
      actors,
    });
  } catch (err) {
    console.error("Error in /api/admin/connections/puzzle:", err);
    return res.status(500).json({ error: "Unexpected server error" });
  }
});

// GET /api/admin/tv/puzzles — list full TV schedule
router.get("/api/admin/tv/puzzles", requireAdmin, async (req, res) => {
  try {
    const { data, error } = await supabase
      .from("tv_puzzles")
      .select(`
        game_number,
        puzzle_date,
        tv_shows (
          title,
          year
        )
      `)
      .order("puzzle_date", { ascending: true });

    if (error) return res.status(500).json({ error: "Failed to fetch TV puzzles" });

    return res.json({
      puzzles: (data || []).map((p) => ({
        gameNumber: p.game_number,
        date: p.puzzle_date,
        title: p.tv_shows?.title || null,
        year: p.tv_shows?.year || null,
      })),
    });
  } catch (err) {
    console.error("Error in /api/admin/tv/puzzles:", err);
    res.status(500).json({ error: "Unexpected error" });
  }
});

// POST /api/admin/tv/puzzles/swap — swap two TV puzzle dates
router.post("/api/admin/tv/puzzles/swap", requireAdmin, async (req, res) => {
  try {
    const { a, b } = req.body || {};

    if (!a || !b || a === b) {
      return res.status(400).json({ error: "Need two different game numbers" });
    }

    const { error } = await supabase.rpc("swap_tv_puzzles", { a, b });

    if (error) {
      console.error("swap_tv_puzzles error:", error);
      return res.status(500).json({ error: "TV swap failed" });
    }

    return res.json({ ok: true, swapped: [a, b] });
  } catch (err) {
    console.error("Error in /api/admin/tv/puzzles/swap:", err);
    return res.status(500).json({ error: "Unexpected error" });
  }
});

// ---------- /api/admin/puzzles/swap ----------
router.post("/api/admin/puzzles/swap", requireAdmin, async (req, res) => {
  try {
    const { a, b } = req.body || {};
    if (!a || !b || a === b) {
      return res.status(400).json({ error: "Need two different game numbers" });
    }

    const { error } = await supabase.rpc("swap_puzzles", { a, b });
    if (error) {
      console.error("swap_puzzles error:", error);
      return res.status(500).json({ error: "Swap failed" });
    }

    res.json({ ok: true });
  } catch (err) {
    console.error("Error in /api/admin/puzzles/swap:", err);
    res.status(500).json({ error: "Unexpected error" });
  }
});

router.get("/api/admin/puzzle-winrates", requireAdmin, async (req, res) => {
  try {
    const { data, error } = await supabase.rpc("puzzle_winrates");
    if (error) throw error;
    res.json({ rows: data || [] });
  } catch (err) {
    console.error("puzzle-winrates error:", err);
    res.status(500).json({ error: "Failed" });
  }
});

router.get("/api/admin/difficulty-data", requireAdmin, async (req, res) => {
  try {
    const { data, error } = await supabase.rpc("difficulty_data");
    if (error) throw error;
    res.json({ rows: data || [] });
  } catch (err) {
    console.error("difficulty-data error:", err);
    res.status(500).json({ error: "Failed" });
  }
});

// Full-history monthly DAU rollup, computed in SQL rather than over a
// day-windowed raw events fetch — see migrations/..._add-monthly-dau-stats-function.js.
// viewer_tz is the admin's own browser IANA timezone so day/month
// boundaries match the rest of the dashboard's local-day convention.
router.get("/api/admin/monthly-dau", requireAdmin, async (req, res) => {
  try {
    const viewerTz = req.query.tz || "UTC";
    const { data, error } = await supabase.rpc("monthly_dau_stats", { viewer_tz: viewerTz });
    if (error) throw error;
    res.json({ rows: data || [] });
  } catch (err) {
    console.error("monthly-dau error:", err);
    res.status(500).json({ error: "Failed" });
  }
});

// GET /api/admin/traffic-sources?days=N — where visitors in this window
// actually came from, grouped by utm_source when a link was tagged,
// otherwise the referring domain, otherwise "direct/none". Each unique
// anon_id counts once, keyed off their EARLIEST "loaded" event within the
// window (fetchAllEvents returns newest-first, so the last write during
// the scan below ends up being the earliest one). meta.acquisition only
// exists on events sent after this feature shipped -- older traffic has
// no acquisition field at all and is reported separately as "pre-tracking".
router.get("/api/admin/traffic-sources", requireAdmin, async (req, res) => {
  try {
    const days = parseInt(req.query.days || "7", 10);
    const since = new Date();
    since.setDate(since.getDate() - days);

    const events = await fetchAllEvents(since.toISOString(), 200000);
    const firstTouch = {};
    for (const row of events) {
      if (row.event_type !== "loaded") continue;
      firstTouch[row.anon_id] = row; // overwritten every match; DESC order means the last write is the earliest
    }

    const counts = {};
    for (const row of Object.values(firstTouch)) {
      const acq = row.meta?.acquisition;
      let key;
      if (!acq) {
        key = "pre-tracking";
      } else if (acq.utm_source) {
        key = acq.utm_source;
      } else if (acq.referrer) {
        try {
          key = new URL(acq.referrer).hostname.replace(/^www\./, "");
        } catch {
          key = "direct/none";
        }
      } else {
        key = "direct/none";
      }
      counts[key] = (counts[key] || 0) + 1;
    }

    const rows = Object.entries(counts)
      .map(([source, visitors]) => ({ source, visitors }))
      .sort((a, b) => b.visitors - a.visitors);

    res.json({ rows, days, totalVisitors: Object.keys(firstTouch).length });
  } catch (err) {
    console.error("traffic-sources error:", err);
    res.status(500).json({ error: "Failed" });
  }
});

// POST /api/admin/six-degrees/generate — the "build a new puzzle with new
// actors" button. Body: { date?: 'YYYY-MM-DD' (defaults to today, UTC),
// replace?: boolean }. Slow (a real BFS search, ~30-90s+) -- this is a
// manual admin action, not a live player request path, so that's fine, but
// the frontend needs a long timeout and a loading state.
router.post("/api/admin/six-degrees/generate", requireAdmin, async (req, res) => {
  try {
    const dateStr = (req.body?.date || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const replace = !!req.body?.replace;
    const pool = await getSixDegreesPgPool();

    const result = await generatePuzzleForDate(pool, { dateStr, replace });
    res.json({ ok: true, ...result });
  } catch (err) {
    // generatePuzzleForDate throws two known, non-server-error outcomes as
    // plain Errors (no typed error class in that module) -- pattern-match
    // their stable message prefixes so callers other than this one
    // frontend (which always sends replace:true and never hits the first
    // case, and only checks res.ok) get a real 4xx instead of a 500 that
    // looks like a crash. Anything else is a genuine server error.
    if (/^A puzzle already exists for/.test(err.message)) {
      return res.status(409).json({ error: err.message });
    }
    if (/^No solvable actor pair found for/.test(err.message)) {
      return res.status(422).json({ error: err.message });
    }
    console.error("six-degrees/generate error:", err);
    res.status(500).json({ error: err.message || "Failed to generate puzzle" });
  }
});

// GET /api/admin/six-degrees/puzzles — every generated puzzle (past and
// already-seeded future ones), ordered by date ascending, so the analytics
// dashboard can show who's paired with who and what's coming up next.
router.get("/api/admin/six-degrees/puzzles", requireAdmin, async (req, res) => {
  try {
    const { data, error } = await supabase
      .from("six_degrees_puzzles")
      .select("game_number, puzzle_date, start_actor_name, end_actor_name, shortest_degrees")
      .order("puzzle_date", { ascending: true });

    if (error) {
      console.error("Supabase error in /api/admin/six-degrees/puzzles:", error);
      return res.status(500).json({ error: "Failed to fetch six degrees puzzles" });
    }

    const puzzles = (data || []).map((p) => ({
      gameNumber: p.game_number,
      date: p.puzzle_date,
      startActor: p.start_actor_name,
      endActor: p.end_actor_name,
      shortestDegrees: p.shortest_degrees,
    }));

    return res.json({ puzzles });
  } catch (err) {
    console.error("Error in /api/admin/six-degrees/puzzles:", err);
    return res.status(500).json({ error: "Unexpected server error" });
  }
});

// GET /api/admin/six-degrees/puzzle — preview a single puzzle by date or
// game number, same shape as the public GET /api/six-degrees/puzzle but
// with none of that route's restrictions (future dates, premium archive
// gating). Admin-key gated, and always returns existingResult: null since
// this is a preview, not tied to any real player's progress.
router.get("/api/admin/six-degrees/puzzle", requireAdmin, async (req, res) => {
  try {
    const date = (req.query.date || "").trim();
    const gameNumber = Number.parseInt(req.query.gameNumber, 10);

    if (!date && !Number.isFinite(gameNumber)) {
      return res.status(400).json({ error: "Provide ?date=YYYY-MM-DD or ?gameNumber=N" });
    }

    let query = supabase
      .from("six_degrees_puzzles")
      .select("game_number, puzzle_date, start_tmdb_actor_id, start_actor_name, start_profile_url, end_tmdb_actor_id, end_actor_name, end_profile_url, canonical_path")
      .limit(1);
    query = date ? query.eq("puzzle_date", date) : query.eq("game_number", gameNumber);

    const { data: puzzleData, error } = await query.maybeSingle();
    if (error || !puzzleData) return res.status(404).json({ error: "Puzzle not found" });

    return res.json({
      gameNumber: puzzleData.game_number,
      date: puzzleData.puzzle_date,
      startActor: { tmdbActorId: puzzleData.start_tmdb_actor_id, name: puzzleData.start_actor_name, profileUrl: puzzleData.start_profile_url },
      endActor: { tmdbActorId: puzzleData.end_tmdb_actor_id, name: puzzleData.end_actor_name, profileUrl: puzzleData.end_profile_url },
      existingResult: null,
      // Admin-only convenience for the preview control centre's "Force win"
      // button -- never exposed on the public /api/six-degrees/puzzle route.
      canonicalPath: puzzleData.canonical_path || null,
    });
  } catch (err) {
    console.error("Error in /api/admin/six-degrees/puzzle:", err);
    return res.status(500).json({ error: "Unexpected server error" });
  }
});

// Real paying members only — filtered on stripe_customer_id IS NOT NULL,
// not on the premium/archive_access flags themselves. Those flags can be
// true for reasons other than an actual Stripe subscription (legacy
// auto-grant rows from before that mechanism was removed), so a
// customer-id filter is the only reliable "did this person actually pay"
// signal available on player_stats today.
router.get("/api/admin/premium-members", requireAdmin, async (req, res) => {
  try {
    const { data, error } = await supabase
      .from("player_stats")
      .select("anon_id, email, stripe_customer_id, premium, created_at, updated_at")
      .not("stripe_customer_id", "is", null)
      .order("updated_at", { ascending: false });
    if (error) throw error;
    res.json({ rows: data || [] });
  } catch (err) {
    console.error("premium-members error:", err);
    res.status(500).json({ error: "Failed" });
  }
});

// ---------- Feedback board moderation ----------
// New suggestions (routes/feedback.js) land as status='pending' and are
// invisible to the public GET until approved here -- this is where
// profanity/clarity gets vetted before anything goes public.
router.get("/api/admin/feedback", requireAdmin, async (req, res) => {
  try {
    const status = ["pending", "approved", "rejected"].includes(req.query.status)
      ? req.query.status
      : "pending";
    const { data, error } = await supabase
      .from("feedback_suggestions")
      .select("id, text, status, created_at")
      .eq("status", status)
      .order("created_at", { ascending: false })
      .limit(500);
    if (error) throw error;
    res.json({ suggestions: data || [] });
  } catch (err) {
    console.error("admin feedback list error:", err);
    res.status(500).json({ error: "Failed" });
  }
});

router.post("/api/admin/feedback/:id/approve", requireAdmin, async (req, res) => {
  try {
    const { error } = await supabase
      .from("feedback_suggestions")
      .update({ status: "approved" })
      .eq("id", Number(req.params.id));
    if (error) throw error;
    res.json({ ok: true });
  } catch (err) {
    console.error("admin feedback approve error:", err);
    res.status(500).json({ error: "Failed" });
  }
});

router.post("/api/admin/feedback/:id/reject", requireAdmin, async (req, res) => {
  try {
    const { error } = await supabase
      .from("feedback_suggestions")
      .update({ status: "rejected" })
      .eq("id", Number(req.params.id));
    if (error) throw error;
    res.json({ ok: true });
  } catch (err) {
    console.error("admin feedback reject error:", err);
    res.status(500).json({ error: "Failed" });
  }
});

// For pulling an already-approved suggestion later (e.g. it turns out to
// be a duplicate, or slips past the initial review) -- deletes outright
// rather than a third status, since an approved-then-pulled idea has no
// use as an audit trail the way a rejected-at-review one does.
router.delete("/api/admin/feedback/:id", requireAdmin, async (req, res) => {
  try {
    const { error } = await supabase
      .from("feedback_suggestions")
      .delete()
      .eq("id", Number(req.params.id));
    if (error) throw error;
    res.json({ ok: true });
  } catch (err) {
    console.error("admin feedback delete error:", err);
    res.status(500).json({ error: "Failed" });
  }
});

module.exports = router;
