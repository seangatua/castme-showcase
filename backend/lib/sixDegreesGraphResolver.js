// lib/sixDegreesGraphResolver.js — bidirectional BFS actor-to-actor
// pathfinder for Six Degrees. Mirrors the ORIGINAL bot_path precompute
// model (not the live-per-request one Bot Replay ended up using): the
// puzzle's start/end pair is fixed for the whole day, so the graph search
// runs ONCE at generation time (via scripts/seedSixDegreesPuzzles.js),
// not per-player. Live requests only ever do cheap per-hop validation
// (routes/sixDegrees.js) or a narrow bounded search for hints -- both far
// cheaper than a full bidirectional BFS, see findNextHopTowardTarget below.
const { getActorCredits } = require("./actorCreditsCache");
const { getMovieCast } = require("./movieCastCache");

const DEFAULT_TITLE_VOTE_FLOOR = 500; // matches the app's existing daily-puzzle SPICE_FLOOR-adjacent threshold

// "obvious path" constraints -- conceptually the same floor pattern as
// seedSixDegreesPuzzles.js's ENDPOINT_POPULARITY_FLOOR/ENDPOINT_BILLING_CAP
// for endpoints, applied to every EDGE instead of just the two ends, but on
// a DIFFERENT popularity scale -- ENDPOINT_POPULARITY_FLOOR=20 is checked
// against movies.popularity_score (this app's own curated column);
// film.popularity here is the raw live TMDB movie_credits popularity
// field, which runs far lower (empirically: even Bill Murray/Kiefer
// Sutherland's best-known, highest-vote-count films top out around 10 on
// this scale). Reusing 20 against the wrong scale made mainstreamOnly
// fail almost every search -- verified empirically against real actor
// pairs before picking 8, not guessed.
const MAINSTREAM_FILM_POPULARITY_FLOOR = 8;
const MAINSTREAM_BILLING_CAP = 10;

async function mapWithConcurrency(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

// Expands one BFS round for a whole frontier at once: fetches every
// frontier actor's qualifying films in parallel, dedups the resulting film
// set (actors in the same frontier often share films), then fetches each
// distinct film's deepened cast in parallel too -- both steps benefit from
// (and grow) the persistent actor/movie caches regardless of which
// puzzle's generation triggered them.
async function expandFrontier(actorIds, titleVoteFloor, mainstreamOnly = false) {
  const creditsPerActor = await mapWithConcurrency(actorIds, 6, (id) => getActorCredits(id, "movie"));

  const filmToActors = new Map(); // filmId -> { title, viaActors: Set<actorId> }
  creditsPerActor.forEach((credits, i) => {
    const actorId = actorIds[i];
    for (const film of credits) {
      if ((film.voteCount || 0) < titleVoteFloor) continue;
      if (mainstreamOnly && (film.popularity || 0) < MAINSTREAM_FILM_POPULARITY_FLOOR) continue;
      let entry = filmToActors.get(film.id);
      if (!entry) {
        entry = { title: film.title, viaActors: new Set() };
        filmToActors.set(film.id, entry);
      }
      entry.viaActors.add(actorId);
    }
  });

  const filmIds = [...filmToActors.keys()];
  const castPerFilm = await mapWithConcurrency(filmIds, 6, (id) => getMovieCast(id));

  // actorId -> [{ personName, filmId, filmTitle, fromActorId }] -- an actor
  // can be reached via multiple films/frontier-actors in the same round;
  // callers just need ONE valid edge, first-seen wins.
  const discovered = new Map();
  filmIds.forEach((filmId, i) => {
    const { title, viaActors } = filmToActors.get(filmId);
    const cast = castPerFilm[i]?.cast || [];
    const castIds = new Set(cast.map((p) => p.tmdbActorId));
    // A frontier actor's OWN filmography is not enough to originate an
    // edge here -- they must also actually appear in THIS film's own
    // deepened cast list (a real credit doesn't guarantee that: someone
    // can be billed/famous enough to clear the floor everywhere else but
    // still fall outside this one film's cap). Skipping ungrounded
    // origins keeps every edge the BFS discovers satisfying the same
    // "both actors share a film present in the deepened cast" rule that
    // routes/sixDegrees.js's validate-link enforces at play time --
    // otherwise generation can produce a canonical path with a first hop
    // the game's own runtime would reject.
    const orderById = new Map(cast.map((p) => [p.tmdbActorId, p.order]));
    const confirmedVia = [...viaActors].filter(
      (id) => castIds.has(id) && (!mainstreamOnly || (orderById.get(id) ?? Infinity) < MAINSTREAM_BILLING_CAP)
    );
    if (confirmedVia.length === 0) return;
    const fromActorId = confirmedVia[0];
    const eligibleCast = mainstreamOnly ? cast.filter((p) => (p.order ?? Infinity) < MAINSTREAM_BILLING_CAP) : cast;
    for (const person of eligibleCast) {
      if (discovered.has(person.tmdbActorId)) continue;
      discovered.set(person.tmdbActorId, {
        name: person.name,
        filmId,
        filmTitle: title,
        fromActorId,
      });
    }
  });

  return discovered;
}

// Returns { canonicalPath, degrees } or null if no path exists within
// maxDegrees. canonicalPath is [{type:'actor'|'film', tmdbId, name}, ...],
// alternating, starting at startActorId and ending at endActorId.
async function findShortestPath({
  startActorId,
  startActorName,
  endActorId,
  endActorName,
  maxDegrees = 6,
  titleVoteFloor = DEFAULT_TITLE_VOTE_FLOOR,
  mainstreamOnly = false,
}) {
  if (startActorId === endActorId) return null;

  const forwardVisited = new Map([[startActorId, { name: startActorName, filmId: null, filmTitle: null, prevActor: null }]]);
  const backwardVisited = new Map([[endActorId, { name: endActorName, filmId: null, filmTitle: null, prevActor: null }]]);
  let forwardFrontier = [startActorId];
  let backwardFrontier = [endActorId];

  const maxHopsEachSide = Math.ceil(maxDegrees / 2);

  for (let round = 0; round < maxHopsEachSide; round++) {
    if (forwardFrontier.length === 0 && backwardFrontier.length === 0) break;

    const expandForward = backwardFrontier.length === 0 || (forwardFrontier.length > 0 && forwardFrontier.length <= backwardFrontier.length);
    const frontier = expandForward ? forwardFrontier : backwardFrontier;
    const visited = expandForward ? forwardVisited : backwardVisited;
    const otherVisited = expandForward ? backwardVisited : forwardVisited;

    const discovered = await expandFrontier(frontier, titleVoteFloor, mainstreamOnly);
    const nextFrontier = [];
    let meeting = null;

    for (const [actorId, edge] of discovered.entries()) {
      if (visited.has(actorId)) continue;
      visited.set(actorId, { name: edge.name, filmId: edge.filmId, filmTitle: edge.filmTitle, prevActor: edge.fromActorId });
      nextFrontier.push(actorId);
      if (otherVisited.has(actorId) && !meeting) meeting = actorId;
    }

    if (meeting) {
      return buildFullPath(meeting, forwardVisited, backwardVisited);
    }

    if (expandForward) forwardFrontier = nextFrontier;
    else backwardFrontier = nextFrontier;
  }

  return null;
}

// Proper bidirectional reconstruction: forward half from start->meeting,
// backward half from meeting->end (reversing backwardVisited's parent
// chain, which points meeting-ward from the end side).
function buildFullPath(meetingActorId, forwardVisited, backwardVisited) {
  const forwardHalf = [];
  let cur = meetingActorId;
  while (true) {
    const node = forwardVisited.get(cur);
    forwardHalf.unshift({ type: "actor", tmdbId: cur, name: node.name });
    if (node.prevActor === null) break;
    forwardHalf.unshift({ type: "film", tmdbId: node.filmId, name: node.filmTitle });
    cur = node.prevActor;
  }

  const backwardHalf = [];
  cur = meetingActorId;
  while (true) {
    const node = backwardVisited.get(cur);
    if (node.prevActor === null) break;
    backwardHalf.push({ type: "film", tmdbId: node.filmId, name: node.filmTitle });
    backwardHalf.push({ type: "actor", tmdbId: node.prevActor, name: backwardVisited.get(node.prevActor).name });
    cur = node.prevActor;
  }

  const fullPath = [...forwardHalf, ...backwardHalf];
  const degrees = fullPath.filter((n) => n.type === "film").length;
  return { canonicalPath: fullPath, degrees };
}

// Bounded, cheap search used ONLY live (hint engine, off-canonical-path
// case) -- NOT the full bidirectional BFS above. Single-direction,
// capped at remaining hops, first valid film shared with the target
// actor's own filmography wins (doesn't need to find the SHORTEST
// remaining path, just ANY real one, since a hint only needs to be
// checkable and true).
async function findNextHopTowardTarget({ currentActorId, targetActorId, targetActorName, remainingHops, titleVoteFloor = DEFAULT_TITLE_VOTE_FLOOR }) {
  if (remainingHops <= 0) return null;
  const targetCredits = await getActorCredits(targetActorId, "movie");
  const targetFilmIds = new Set(targetCredits.filter((f) => (f.voteCount || 0) >= titleVoteFloor).map((f) => f.id));

  const currentCredits = await getActorCredits(currentActorId, "movie");
  const qualifying = currentCredits.filter((f) => (f.voteCount || 0) >= titleVoteFloor);

  // Direct hit: current actor and target share a film outright. Filmography
  // overlap alone isn't proof of a valid hop -- both actors must actually
  // appear in that film's own deepened cast list (see expandFrontier's
  // identical guard above), so every direct-hit candidate is confirmed
  // against getMovieCast before being trusted as a hint.
  const directCandidates = qualifying.filter((film) => targetFilmIds.has(film.id));
  if (directCandidates.length > 0) {
    const castPerCandidate = await mapWithConcurrency(directCandidates, 6, (f) => getMovieCast(f.id));
    for (let i = 0; i < directCandidates.length; i++) {
      const castIds = new Set((castPerCandidate[i]?.cast || []).map((p) => p.tmdbActorId));
      if (castIds.has(currentActorId) && castIds.has(targetActorId)) {
        const film = directCandidates[i];
        return [{ type: "film", tmdbId: film.id, name: film.title }, { type: "actor", tmdbId: targetActorId, name: targetActorName }];
      }
    }
  }

  if (remainingHops <= 1) return null; // one hop left and no direct hit -- can't get there from here

  // One-level lookahead: does any of current actor's films have a cast
  // member who shares a (deepened-cast-confirmed) film with the target?
  //
  // Used to fetch each candidate co-star's credits one at a time inside a
  // nested loop -- up to 15 films' worth of cast (hundreds of people),
  // awaited sequentially. That's what made hints slow: hundreds of
  // one-at-a-time round-trips instead of a handful of concurrent batches.
  //
  // Fixed once by fetching ALL unique candidates' credits concurrently up
  // front before checking any of them -- much better worst case, but it
  // gave up the old code's best-case short-circuit (returning the instant
  // a match was found, often within the first few candidates checked):
  // every hint now paid for every candidate's credits regardless of where
  // the match actually was. This batches instead: dedupe candidates
  // across films first (a frequent collaborator often shows up in several
  // of the current actor's films -- no need to fetch them twice), then
  // fetch+check in fixed-size concurrent chunks, stopping as soon as a
  // chunk yields a match. Keeps the worst-case concurrency win while
  // restoring the common-case "found it in the first batch" speed.
  const CHECK_CHUNK_SIZE = 8;
  const filmsToCheck = qualifying.slice(0, 15);
  const castPerFilm = await mapWithConcurrency(filmsToCheck, 6, (f) => getMovieCast(f.id));

  // Flatten to one candidate list up front (deduped by actor id, first
  // film association kept) so chunking below doesn't need to track
  // per-film indices separately.
  const candidatesById = new Map(); // actorId -> { name, filmId, filmTitle }
  filmsToCheck.forEach((film, i) => {
    const cast = castPerFilm[i]?.cast || [];
    const castIds = new Set(cast.map((p) => p.tmdbActorId));
    if (!castIds.has(currentActorId)) return; // current actor must be grounded in THIS film too
    for (const person of cast) {
      if (person.tmdbActorId === currentActorId) continue;
      if (candidatesById.has(person.tmdbActorId)) continue;
      candidatesById.set(person.tmdbActorId, { name: person.name, filmId: film.id, filmTitle: film.title });
    }
  });
  const candidates = [...candidatesById.entries()].map(([actorId, info]) => ({ actorId, ...info }));

  for (let start = 0; start < candidates.length; start += CHECK_CHUNK_SIZE) {
    const chunk = candidates.slice(start, start + CHECK_CHUNK_SIZE);
    const creditsList = await mapWithConcurrency(chunk, CHECK_CHUNK_SIZE, (c) => getActorCredits(c.actorId, "movie"));

    for (let i = 0; i < chunk.length; i++) {
      const person = chunk[i];
      const targetSharedCandidates = creditsList[i].filter(
        (f) => (f.voteCount || 0) >= titleVoteFloor && targetFilmIds.has(f.id)
      );
      for (const sharedFilm of targetSharedCandidates) {
        const { cast: sharedCast } = await getMovieCast(sharedFilm.id);
        const sharedCastIds = new Set(sharedCast.map((p) => p.tmdbActorId));
        if (sharedCastIds.has(person.actorId) && sharedCastIds.has(targetActorId)) {
          return [
            { type: "film", tmdbId: person.filmId, name: person.filmTitle },
            { type: "actor", tmdbId: person.actorId, name: person.name },
          ];
        }
      }
    }
  }

  return null;
}

module.exports = { findShortestPath, findNextHopTowardTarget, DEFAULT_TITLE_VOTE_FLOOR };
