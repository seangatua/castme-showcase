// lib/sixDegreesPuzzleGenerator.js — the actual "pick a pair, BFS it, grade
// it" logic shared by scripts/seedSixDegreesPuzzles.js (the daily batch
// job) and routes/admin.js's on-demand /api/admin/six-degrees/generate
// (the "reroll this puzzle" button). Pulled out of the script so both
// callers run the exact same generation logic instead of drifting apart.
//
// Same cost profile as the batch job: a real bidirectional BFS per
// attempt, ~30-60s+ on a cold cache, up to MAX_ATTEMPTS_PER_DAY attempts —
// this is a slow, manual/admin-triggered operation, never a live player
// request path.
const { findShortestPath } = require("./sixDegreesGraphResolver");
const { computeMeanPopularity } = require("./sixDegreesGrading");

const MAX_ATTEMPTS_PER_DAY = parseInt(process.env.SIX_DEGREES_MAX_ATTEMPTS || "6", 10);
// 2 used to be rejected as "boring/direct co-stars" -- true for a random
// actor pool, but not once every endpoint is required to have a real body
// of work (see ENDPOINT_MIN_QUALIFYING_ROLES below): two A-listers are
// almost always 1-2 degrees apart via shared ensemble casts, so requiring
// 3+ against THIS pool starved generation (558 of 565 real attempts in one
// batch failed on this alone, before ever reaching the mainstream-path
// check). A 2-degree puzzle between two genuine stars is still a real
// puzzle -- the player doesn't know which single film connects them.
const MIN_DEGREES = 2;
const MAX_DEGREES = 5;
const ENDPOINT_COOLDOWN_DAYS = 30; // don't reuse an actor as an endpoint within this window

// Endpoint notability: a single lead-billed role in one popular-enough movie
// (the old filter -- order<3 in one popularity_score>=20 movie) let through
// one-hit-wonders with near-zero actual recognition. A follow-up pass
// (order<6, popularity_score>=5, >=6 qualifying roles) fixed the worst
// offenders (Bodhi Rae Breathnach, Nick Robinson, Jennifer Ehle, Ci Sha all
// correctly excluded) but was still too loose on two axes: order_index<6
// counts a supporting/ensemble role as "lead", and movie-level
// popularity_score is TMDB's own volatile trending metric -- it does NOT
// track real audience reach and let borderline names slip through (Tony
// Leung Chiu-wai, Regina Hall both still cleared it, despite not being the
// broad, instantly-recognizable faces this game wants as start/finish).
//
// vote_count (how many people actually rated the movie on TMDB) is a much
// steadier proxy for "widely seen" than popularity_score. Requiring TOP-3
// billing (not top-6) in enough such movies is what finally drew a clean
// line: every actor this game should headline (Zendaya, Will Smith, Tom
// Holland, Marlon Wayans, Samuel L. Jackson, Adam Sandler, Zoe Saldaña) has
// >=8 top-3-billed roles in movies with vote_count>=1000; every actor that
// should stay a mid-path connector, not a face (Tony Leung Chiu-wai, Regina
// Hall, Bodhi Rae Breathnach, Jennifer Ehle, Nick Robinson, Ci Sha) tops out
// at 6. 8 is the clean line between them.
const ENDPOINT_BILLING_CAP = 3; // order_index < this = top-3-billed (true lead, not ensemble)
const ENDPOINT_MOVIE_VOTE_FLOOR = 1000; // per-movie floor -- vote_count, not popularity_score (steadier, less trend-driven)
const ENDPOINT_MIN_QUALIFYING_ROLES = 8; // how many such roles are required to count as "has a body of work"

// Franchise exception: a MAIN-CAST player in one of these iconic
// blockbusters is still a broadly recognizable face even without an
// independent body of work (e.g. Rupert Grint -- always billed 3rd/4th
// across the Harry Potter series with tens of thousands of votes each,
// but has zero qualifying top-3 roles outside it, so the main filter alone
// would wrongly exclude him). Originally capped at <6 with no vote_count
// floor, which let in actual supporting/villain players with no broader
// recognition -- Jim Broadbent (5th-billed Slughorn, one Harry Potter
// film) and Tim Blake Nelson (5th/6th-billed in three different Marvel
// films, never a lead) both cleared it despite having zero top-3-billed
// roles anywhere in their real filmography. <4 plus the same vote_count
// floor as the main filter keeps the exception for genuine main-cast
// members without reopening it to one-scene franchise villains.
const FRANCHISE_BILLING_CAP = 4;
const FRANCHISE_TITLE_PATTERNS = [
  "%harry potter%",
  "%fantastic beasts%",
  "%lord of the rings%",
  "%the hobbit%",
  "%star wars%",
  "%avengers%",
  "%iron man%",
  "%captain america%",
  "%captain marvel%",
  "%thor%",
  "%guardians of the galaxy%",
  "%black panther%",
  "%black widow%",
  "%doctor strange%",
  "%ant-man%",
  "%eternals%",
  "%shang-chi%",
  "%spider-man: homecoming%",
  "%spider-man: far from home%",
  "%spider-man: no way home%",
  "%ocean's eleven%",
  "%ocean's twelve%",
  "%ocean's thirteen%",
  "%ocean's eight%",
];

function pairKeyFor(idA, idB) {
  return idA < idB ? `${idA}-${idB}` : `${idB}-${idA}`;
}

// voteFloorOverride: optional, raises the vote_count bar above the module
// default for BOTH the body-of-work and franchise CTEs -- restores a CLI
// knob regenerateTestPuzzle.js used to have before this pool logic moved
// into this shared module (biasing test-puzzle regeneration toward an
// even-more-famous slice of the pool than the standard gate). Omitted/
// undefined preserves today's exact default behavior.
async function fetchNotableActorPool(pool, { voteFloorOverride } = {}) {
  const voteFloor = voteFloorOverride ?? ENDPOINT_MOVIE_VOTE_FLOOR;
  const { rows } = await pool.query(
    `
    WITH body_of_work_pool AS (
      SELECT id, name, profile_url FROM (
        SELECT DISTINCT ON (mc.tmdb_actor_id) mc.tmdb_actor_id AS id, mc.actor_name AS name, mc.profile_url,
          count(*) OVER (PARTITION BY mc.tmdb_actor_id) AS qualifying_count
        FROM movie_cast mc JOIN movies m ON m.id = mc.movie_id
        WHERE mc.order_index < $1 AND m.vote_count >= $2 AND mc.tmdb_actor_id IS NOT NULL
        ORDER BY mc.tmdb_actor_id, m.vote_count DESC
      ) x
      WHERE qualifying_count >= $3
    ),
    franchise_pool AS (
      SELECT DISTINCT ON (mc.tmdb_actor_id) mc.tmdb_actor_id AS id, mc.actor_name AS name, mc.profile_url
      FROM movie_cast mc JOIN movies m ON m.id = mc.movie_id
      WHERE mc.order_index < $4 AND m.vote_count >= $2 AND mc.tmdb_actor_id IS NOT NULL AND m.title ILIKE ANY($5)
      ORDER BY mc.tmdb_actor_id, m.vote_count DESC
    )
    SELECT id, name, profile_url FROM body_of_work_pool
    UNION
    SELECT id, name, profile_url FROM franchise_pool
    `,
    [ENDPOINT_BILLING_CAP, voteFloor, ENDPOINT_MIN_QUALIFYING_ROLES, FRANCHISE_BILLING_CAP, FRANCHISE_TITLE_PATTERNS]
  );
  return rows;
}

async function fetchRecentlyUsedActorIds(pool, withinDays) {
  const { rows } = await pool.query(
    `
    SELECT start_tmdb_actor_id AS id FROM six_degrees_puzzles WHERE puzzle_date >= CURRENT_DATE - $1::int
    UNION
    SELECT end_tmdb_actor_id AS id FROM six_degrees_puzzles WHERE puzzle_date >= CURRENT_DATE - $1::int
    `,
    [withinDays]
  );
  return new Set(rows.map((r) => r.id));
}

async function fetchUsedPairKeys(pool) {
  const { rows } = await pool.query(`SELECT pair_key FROM six_degrees_puzzles`);
  return new Set(rows.map((r) => r.pair_key));
}

function pickRandomPair(actorPool, excludeIds) {
  const eligible = actorPool.filter((a) => !excludeIds.has(a.id));
  if (eligible.length < 2) return null;
  const a = eligible[Math.floor(Math.random() * eligible.length)];
  let b;
  let guard = 0;
  do {
    b = eligible[Math.floor(Math.random() * eligible.length)];
    guard++;
  } while (b.id === a.id && guard < 20);
  if (b.id === a.id) return null;
  return [a, b];
}

// Runs the actual attempt loop for ONE puzzle: picks candidate pairs from
// actorPool (skipping anything in excludeIds or already used as a pair),
// BFS-resolves each until one lands in the 3-5 degree "not boring, not
// obscure" band on the UNRESTRICTED graph, AND has a real mainstream/
// "obvious" path within 6 degrees.
//
// That second condition is load-bearing, not cosmetic: the unrestricted
// BFS's first-seen-wins tie-breaking (see sixDegreesGraphResolver.js) can
// connect two actors through a chain of genuinely obscure titles/bit-part
// actors nobody would ever guess -- technically a valid shortest path, but
// unsolvable in practice for a human with no hints. A pair only counts as
// "solvable" here if a real player could plausibly find SOME path, even if
// not this exact one -- which is exactly what the mainstream-constrained
// pass checks. Puzzles used to get accepted on the unrestricted path alone;
// most of them (7 of the first 9 generated) turned out to have no
// mainstream path at all, which is what "actors have no correlation"
// looks like from the player's side. Doubles the BFS cost per attempt
// (two real searches instead of one), which is fine -- this only ever
// runs as a slow, manual/admin-triggered operation.
//
// Returns null if no valid pair was found in maxAttempts tries — a
// legitimate outcome the caller must handle (log+skip for the batch job,
// a clear error for the admin button).
async function findValidPuzzle(pool, { actorPool, usedPairKeys, recentlyUsedIds, onAttempt, maxAttempts = MAX_ATTEMPTS_PER_DAY }) {
  const triedIds = new Set();

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const excludeIds = new Set([...recentlyUsedIds, ...triedIds]);
    const pair = pickRandomPair(actorPool, excludeIds);
    if (!pair) {
      onAttempt?.({ type: "pool-exhausted", attempt });
      break;
    }
    const [a, b] = pair;
    const pairKey = pairKeyFor(a.id, b.id);
    if (usedPairKeys.has(pairKey)) {
      triedIds.add(a.id);
      continue;
    }

    onAttempt?.({ type: "trying", attempt, a, b });
    const result = await findShortestPath({
      startActorId: a.id,
      startActorName: a.name,
      endActorId: b.id,
      endActorName: b.name,
      maxDegrees: MAX_DEGREES,
    });
    onAttempt?.({ type: "resolved", attempt, a, b, result });

    if (!result) {
      triedIds.add(a.id);
      triedIds.add(b.id);
      continue;
    }
    if (result.degrees < MIN_DEGREES) {
      onAttempt?.({ type: "too-easy", attempt, a, b, degrees: result.degrees });
      triedIds.add(a.id);
      triedIds.add(b.id);
      continue;
    }

    onAttempt?.({ type: "checking-solvable", attempt, a, b });
    const obvious = await findShortestPath({
      startActorId: a.id,
      startActorName: a.name,
      endActorId: b.id,
      endActorName: b.name,
      maxDegrees: 6,
      mainstreamOnly: true,
    });
    onAttempt?.({ type: "solvable-check-resolved", attempt, a, b, obvious });

    if (!obvious) {
      onAttempt?.({ type: "no-obvious-path", attempt, a, b });
      triedIds.add(a.id);
      triedIds.add(b.id);
      continue;
    }

    const obviousMeanPopularity = await computeMeanPopularity(obvious.canonicalPath);
    const canonicalMeanPopularity = await computeMeanPopularity(result.canonicalPath);
    return { a, b, pairKey, ...result, obvious, obviousMeanPopularity, canonicalMeanPopularity };
  }

  return null;
}

async function insertPuzzle(pool, { gameNumber, dateStr, accepted, obvious, obviousMeanPopularity, canonicalMeanPopularity }) {
  await pool.query(
    `INSERT INTO six_degrees_puzzles
      (game_number, puzzle_date, start_tmdb_actor_id, start_actor_name, start_profile_url,
       end_tmdb_actor_id, end_actor_name, end_profile_url, pair_key, canonical_path, shortest_degrees,
       obvious_path, obvious_degrees, obvious_mean_popularity, canonical_mean_popularity)
     VALUES ($1, $2::date, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $12::jsonb, $13, $14, $15)`,
    [
      gameNumber,
      dateStr,
      accepted.a.id,
      accepted.a.name,
      accepted.a.profile_url,
      accepted.b.id,
      accepted.b.name,
      accepted.b.profile_url,
      accepted.pairKey,
      JSON.stringify(accepted.canonicalPath),
      accepted.degrees,
      obvious ? JSON.stringify(obvious.canonicalPath) : null,
      obvious ? obvious.degrees : null,
      obviousMeanPopularity,
      canonicalMeanPopularity,
    ]
  );
}

// UPDATEs an existing row in place (same id/game_number) rather than
// delete+insert -- simplest way to satisfy the pair_key/puzzle_date/
// game_number UNIQUE constraints without juggling a temporary delete, and
// keeps the game_number stable in case anything already references it.
async function updatePuzzle(pool, { gameNumber, accepted, obvious, obviousMeanPopularity, canonicalMeanPopularity }) {
  await pool.query(
    `UPDATE six_degrees_puzzles SET
       start_tmdb_actor_id = $2, start_actor_name = $3, start_profile_url = $4,
       end_tmdb_actor_id = $5, end_actor_name = $6, end_profile_url = $7,
       pair_key = $8, canonical_path = $9::jsonb, shortest_degrees = $10,
       obvious_path = $11::jsonb, obvious_degrees = $12, obvious_mean_popularity = $13,
       canonical_mean_popularity = $14
     WHERE game_number = $1`,
    [
      gameNumber,
      accepted.a.id,
      accepted.a.name,
      accepted.a.profile_url,
      accepted.b.id,
      accepted.b.name,
      accepted.b.profile_url,
      accepted.pairKey,
      JSON.stringify(accepted.canonicalPath),
      accepted.degrees,
      obvious ? JSON.stringify(obvious.canonicalPath) : null,
      obvious ? obvious.degrees : null,
      obviousMeanPopularity,
      canonicalMeanPopularity,
    ]
  );
}

// Arbitrary constant for pg_advisory_lock -- any fixed int works, it just
// needs to be the same value every call so concurrent callers actually
// contend on it. Scoped to a single dedicated client (not the pool) since
// session-level advisory locks are tied to the connection that took them;
// pool.query() alone can silently hand different calls different
// connections, which would make the lock a no-op.
const GENERATE_PUZZLE_LOCK_KEY = 6061926; // "SIXDEG" on a phone keypad, arbitrarily

// Top-level entry point for the admin "generate/reroll" button: finds a
// fresh valid pair for `dateStr` and either inserts a new row (no puzzle
// exists yet for that date) or replaces the existing one in place (same
// game_number, new actors) when `replace` is true. Throws a descriptive
// error rather than returning null on failure, since the caller (an admin
// HTTP route) wants a clear message, not a silent no-op.
//
// Holds a Postgres advisory lock for the ENTIRE call (including the
// 30-90s+ BFS search) -- the game_number allocation (MAX+1, read outside
// any transaction) and the eventual insert/update are far enough apart in
// time that two concurrent admin requests could both read the same MAX
// and then collide on the UNIQUE game_number constraint, or silently
// clobber each other's replace on the same date. Serializing the whole
// operation is the simplest correct fix for a low-traffic, admin-only
// tool where "the next generate request waits for this one to finish" is
// a perfectly acceptable cost -- it was already going to take 30-90s
// regardless.
async function generatePuzzleForDate(pool, { dateStr, replace = false, onAttempt } = {}) {
  const client = await pool.connect();
  try {
    await client.query("SELECT pg_advisory_lock($1)", [GENERATE_PUZZLE_LOCK_KEY]);

    const { rows: existingRows } = await client.query(
      `SELECT game_number FROM six_degrees_puzzles WHERE puzzle_date = $1::date`,
      [dateStr]
    );
    const existing = existingRows[0] || null;
    if (existing && !replace) {
      throw new Error(`A puzzle already exists for ${dateStr} (#${existing.game_number}). Pass replace:true to reroll it.`);
    }

    let gameNumber = existing?.game_number;
    if (!gameNumber) {
      const { rows: maxRows } = await client.query(`SELECT MAX(game_number) AS max FROM six_degrees_puzzles`);
      gameNumber = (maxRows[0]?.max || 0) + 1;
    }

    const actorPool = await fetchNotableActorPool(client);
    const usedPairKeys = await fetchUsedPairKeys(client);
    // Replacing this exact date's own current pair shouldn't block reuse of
    // its own two actors as a NEW pairing with someone else -- but since a
    // reroll is explicitly "give me different actors," excluding them via
    // recentlyUsedIds (which already covers the last 30 days including this
    // puzzle's own date) is the correct, simpler behavior: the old pair
    // can't come right back, which is exactly what "new actors" means.
    const recentlyUsedIds = await fetchRecentlyUsedActorIds(client, ENDPOINT_COOLDOWN_DAYS);

    const accepted = await findValidPuzzle(client, { actorPool, usedPairKeys, recentlyUsedIds, onAttempt });
    if (!accepted) {
      throw new Error(`No solvable actor pair found for ${dateStr} after ${MAX_ATTEMPTS_PER_DAY} attempts. Try again.`);
    }

    if (existing) {
      await updatePuzzle(client, { gameNumber, accepted, obvious: accepted.obvious, obviousMeanPopularity: accepted.obviousMeanPopularity, canonicalMeanPopularity: accepted.canonicalMeanPopularity });
    } else {
      await insertPuzzle(client, { gameNumber, dateStr, accepted, obvious: accepted.obvious, obviousMeanPopularity: accepted.obviousMeanPopularity, canonicalMeanPopularity: accepted.canonicalMeanPopularity });
    }

    return {
      gameNumber,
      dateStr,
      startActor: accepted.a.name,
      endActor: accepted.b.name,
      degrees: accepted.degrees,
      obviousDegrees: accepted.obvious?.degrees ?? null,
      replaced: !!existing,
    };
  } finally {
    await client.query("SELECT pg_advisory_unlock($1)", [GENERATE_PUZZLE_LOCK_KEY]).catch(() => {});
    client.release();
  }
}

module.exports = {
  pairKeyFor,
  fetchNotableActorPool,
  fetchRecentlyUsedActorIds,
  fetchUsedPairKeys,
  pickRandomPair,
  findValidPuzzle,
  insertPuzzle,
  updatePuzzle,
  generatePuzzleForDate,
  MAX_ATTEMPTS_PER_DAY,
  MIN_DEGREES,
  MAX_DEGREES,
  ENDPOINT_BILLING_CAP,
  ENDPOINT_MOVIE_VOTE_FLOOR,
  ENDPOINT_MIN_QUALIFYING_ROLES,
  FRANCHISE_BILLING_CAP,
  FRANCHISE_TITLE_PATTERNS,
  ENDPOINT_COOLDOWN_DAYS,
};
