// api.js (for phone deployment)

export const API_BASE = import.meta.env.VITE_API_BASE || "https://casted.onrender.com";

// Get IANA timezone string from the browser
function getClientTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "";
  } catch {
    return "";
  }
}

// NEW: global preview guard (runtime flag)
// We set this from App.jsx when preview mode is detected.
let __previewMode = false;
export function setPreviewMode(enabled) {
  __previewMode = !!enabled;
}

// Captured once per real page load, not per SPA navigation -- document.referrer
// reflects whatever page actually linked here, and utm_* params only ever
// appear on that first URL (pushState navigation never touches the query
// string). Reused for the lifetime of the tab so every "loaded" event can
// be sliced by where the visit actually came from (a posted link, search,
// direct, etc.), not just where in the app someone ended up.
const ACQUISITION = (() => {
  try {
    const params = new URLSearchParams(window.location.search);
    return {
      referrer: document.referrer || null,
      utm_source: params.get("utm_source") || null,
      utm_medium: params.get("utm_medium") || null,
      utm_campaign: params.get("utm_campaign") || null,
    };
  } catch {
    return { referrer: null, utm_source: null, utm_medium: null, utm_campaign: null };
  }
})();

export async function fetchPuzzle(day = "today") {
  const params = new URLSearchParams();
  params.set("day", day);
  const anonId = getOrCreateAnonId();
  if (anonId) params.set("anonId", anonId);
  const tz = getClientTimeZone();
  if (tz) params.set("tz", tz);

  const res = await fetch(`${API_BASE}/api/puzzle?${params.toString()}`);
  if (!res.ok) {
    throw new Error(`Failed to load puzzle: ${res.status}`);
  }
  return res.json(); // now includes resolvedTz and targetDate for logging
}

export async function searchMovies(query) {
  const q = query.trim();
  if (!q) return [];

  const res = await fetch(
    `${API_BASE}/api/search-movies?query=${encodeURIComponent(q)}`
  );

  if (!res.ok) {
    console.error("Movie search failed", res.status);
    return [];
  }

  return res.json();
}

export async function fetchTVPuzzle(day = "today") {
  const params = new URLSearchParams();
  params.set("day", day);
  const anonId = getOrCreateAnonId();
  if (anonId) params.set("anonId", anonId);
  const tz = getClientTimeZone();
  if (tz) params.set("tz", tz);
  const res = await fetch(`${API_BASE}/api/tv/puzzle?${params.toString()}`);
  if (res.status === 403) {
    const body = await res.json().catch(() => ({}));
    const err = new Error("locked");
    err.locked = true;
    err.reason = body.reason;
    throw err;
  }
  if (!res.ok) throw new Error(`Failed to load TV puzzle: ${res.status}`);
  return res.json();
}

export async function searchShows(query) {
  const q = query.trim();
  if (!q) return [];
  const res = await fetch(`${API_BASE}/api/tv/search-shows?query=${encodeURIComponent(q)}`);
  if (!res.ok) return [];
  return res.json();
}

export async function fetchTVArchive() {
  const res = await fetch(`${API_BASE}/api/tv/archive`);
  if (!res.ok) throw new Error(`Failed to load TV archive: ${res.status}`);
  return res.json();
}

// Testing helper: get server time in a timezone
export async function getServerTimeInTz(tz) {
  const params = new URLSearchParams();
  if (tz) params.set("tz", tz);
  const res = await fetch(`${API_BASE}/api/time?${params.toString()}`);
  if (!res.ok) {
    console.error("getServerTimeInTz failed", res.status);
    return null;
  }
  return res.json();
}

/* ---------- analytics helpers ---------- */

export function getOrCreateAnonId() {
  try {
    if (typeof window === "undefined") return null;
    const key = "casted_anon_id";
    let id = localStorage.getItem(key);

    const hasStats = !!localStorage.getItem("casted-stats-v1");

    // MIGRATION: if stats exist but id is missing, create id once
    if (!id && hasStats) {
      id = window.crypto?.randomUUID
        ? crypto.randomUUID()
        : Math.random().toString(36).slice(2) + Date.now().toString(36);
      localStorage.setItem(key, id);
    }

    // First-time visitors: create id only if neither exists
    if (!id && !hasStats) {
      id = window.crypto?.randomUUID
        ? crypto.randomUUID()
        : Math.random().toString(36).slice(2) + Date.now().toString(36);
      localStorage.setItem(key, id);
    }

    return localStorage.getItem(key);
  } catch (err) {
    console.error("Failed to get anon id", err);
    return null;
  }
}

export async function trackEvent(eventType, payload = {}) {
  try {

    if (__previewMode) return;

    const anonId = getOrCreateAnonId();
    if (!anonId) return;

    const body = {
      anonId,
      eventType,
      gameNumber: payload.gameNumber ?? null,
      meta: {
        ...(payload.meta ?? {}),
        gameType: payload.gameType ?? payload.meta?.gameType ?? "movie",
        // Only the "loaded" event needs this -- it's the same value all
        // session, so attaching it to every guess/share/etc event would
        // just be redundant noise on rows that already share an anon_id.
        ...(eventType === "loaded" ? { acquisition: ACQUISITION } : {}),
      },
    };

    await fetch(`${API_BASE}/api/track`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      keepalive: true,
    });
  } catch (err) {
    console.error("trackEvent failed", err);
  }
}

export async function fetchRemoteStats(gameType = "movie") {
  if (__previewMode) return null;

  const anonId = getOrCreateAnonId();
  if (!anonId) return null;

  try {
    const res = await fetch(
      `${API_BASE}/api/stats?anonId=${encodeURIComponent(anonId)}&gameType=${gameType}`
    );

    if (!res.ok) {
      console.error("fetchRemoteStats failed", res.status);
      return null;
    }

    const data = await res.json();
    return data.stats || null;
  } catch (err) {
    console.error("fetchRemoteStats error", err);
    return null;
  }
}

export async function applyGameResultOnServer(result, guessesUsed, gameNumber, isHardMode = false, gameType = "movie") {
  if (__previewMode) return null;

  const anonId = getOrCreateAnonId();
  if (!anonId) return null;

  try {
    const res = await fetch(`${API_BASE}/api/stats/apply-result`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ anonId, result, guessesUsed, gameNumber, isHardMode , gameType }),
    });

    if (!res.ok) {
      console.error("applyGameResultOnServer failed", res.status);
      return null;
    }

    const data = await res.json().catch(() => null);
    return data?.stats || null;
  } catch (err) {
    console.error("applyGameResultOnServer error", err);
    return null;
  }
}

export async function submitGuess({ gameNumber, guess, guessMovieId, answerTitle, gameType = "movie" }) {
  /**if (__previewMode) {
    return { outcome: "wrong" };
  }**/
  try {
    const anonId = getOrCreateAnonId();
    const res = await fetch(`${API_BASE}/api/guess`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ gameNumber, guess, guessMovieId, answerTitle, anonId, gameType, preview: __previewMode }),
    });
    if (!res.ok) {
      console.error("submitGuess failed", res.status);
      return { outcome: "wrong" };
    }
    return res.json();
  } catch (err) {
    console.error("submitGuess error", err);
    return { outcome: "wrong" };
  }
}

export async function revealActor({ gameNumber, actorIndex, actorName, gameType = "movie" }) {
  if (__previewMode) return;
  try {
    const anonId = getOrCreateAnonId();
    await fetch(`${API_BASE}/api/reveal-actor`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ gameNumber, actorIndex, actorName, anonId, gameType, }),
      keepalive: true,
    });
  } catch (err) {
    console.error("revealActor error", err);
  }
}
// Add to api.js
export function getAdminKey() {
  try {
    const k = localStorage.getItem("casted_admin_key");
    return k || null;
  } catch { return null; }
}

export function setAdminKey(k) {
  try { localStorage.setItem("casted_admin_key", k); } catch {}
}

export async function fetchAdminPuzzle({ date, gameNumber, adminKey }) {
  const params = new URLSearchParams();
  if (date) params.set("date", date);
  if (gameNumber) params.set("gameNumber", String(gameNumber));

  const res = await fetch(`${API_BASE}/api/admin/puzzle?${params.toString()}`, {
    headers: { "x-admin-key": adminKey },
  });
  if (!res.ok) throw new Error(`Admin preview failed: ${res.status}`);
  return res.json();
}
export async function fetchArchive() {
  const res = await fetch(`${API_BASE}/api/archive`);
  if (!res.ok) throw new Error(`Failed to load archive: ${res.status}`);
  return res.json(); // expects array of { gameNumber, date, movie: { title } }
}

export async function fetchPuzzleByDate(date) {
  const params = new URLSearchParams();
  params.set("day", date);
  const anonId = getOrCreateAnonId();
  if (anonId) params.set("anonId", anonId);
  const tz = getClientTimeZone();
  if (tz) params.set("tz", tz);
  const res = await fetch(`${API_BASE}/api/puzzle?${params.toString()}`);
  if (res.status === 403) {
    const body = await res.json().catch(() => ({}));
    const err = new Error("locked");
    err.locked = true;
    err.reason = body.reason;
    throw err;
  }
  if (!res.ok) throw new Error(`Failed to load puzzle: ${res.status}`);
  return res.json();
}

export async function fetchPercentile(gameNumber, attempts, result) {
  try {
    const res = await fetch(
      `${API_BASE}/api/puzzle/${gameNumber}/percentile?attempts=${attempts}&result=${result}`
    );
    if (!res.ok) return null;
    const data = await res.json();
    return data.percentile ?? null;
  } catch {
    return null;
  }
}

export async function fetchStatsDepth({ gameType = "movie" } = {}) {
  const anonId = getOrCreateAnonId();
  const res = await fetch(
    `${API_BASE}/api/stats/depth?anonId=${encodeURIComponent(anonId)}&gameType=${gameType}`
  );
  if (res.status === 403) {
    const err = new Error("locked");
    err.locked = true;
    throw err;
  }
  if (!res.ok) throw new Error("Failed to load stats depth");
  return res.json();
}

export async function fetchTodayDistribution({ gameNumber, gameType = "movie" } = {}) {
  const anonId = getOrCreateAnonId();
  const params = new URLSearchParams({ anonId, gameNumber: String(gameNumber), gameType });
  const res = await fetch(`${API_BASE}/api/stats/today-distribution?${params.toString()}`);
  if (res.status === 403) {
    const err = new Error("locked");
    err.locked = true;
    throw err;
  }
  if (!res.ok) throw new Error("Failed to load today's distribution");
  return res.json();
}

/* --------- push notifications --------- */

// Helper: Convert base64 VAPID key to Uint8Array
function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding)
    .replace(/-/g, "+")
    .replace(/_/g, "/");

  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);

  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function subscribeToPush() {
  try {
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
      console.warn("Push not supported");
      return false;
    }

    if (Notification.permission === "denied") return false;

    let permission = Notification.permission;
    if (permission !== "granted") {
      permission = await Notification.requestPermission();
    }
    if (permission !== "granted") return false;

    // Register SW if not already registered
    let reg;
    try {
      reg = await navigator.serviceWorker.register("/sw.js");
    } catch {
      // Already registered — get existing
    }

    // Wait for ready with a 10s timeout
    reg = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error("SW ready timeout")), 10000)
      ),
    ]);

    const vapidRes = await fetch(`${API_BASE}/api/push/vapid-public-key`);
    if (!vapidRes.ok) return false;
    const { publicKey } = await vapidRes.json();

    let subscription = await reg.pushManager.getSubscription();
    if (!subscription) {
      const applicationServerKey = urlBase64ToUint8Array(publicKey);
      subscription = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey,
      });
    }

    const anonId = getOrCreateAnonId();
    const saveRes = await fetch(`${API_BASE}/api/push/subscribe`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        anonId,
        subscription,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      }),
    });

    if (!saveRes.ok) {
      const text = await saveRes.text();
      console.error("Failed to save push subscription:", saveRes.status, text);
      return false;
    }

    console.log("Push subscription saved successfully");
    return true;
  } catch (err) {
    console.error("subscribeToPush error:", err);
    return false;
  }
}

export async function subscribeEmail({ email, timezone }) {
  try {
    const anonId = getOrCreateAnonId();
    if (!anonId) return false;

    const res = await fetch(`${API_BASE}/api/email/subscribe`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ anonId, email, timezone }),
    });

    return res.ok;
  } catch (err) {
    console.error("subscribeEmail failed", err);
    return false;
  }
}

/* --------- CastMe Premium billing --------- */

export async function createCheckoutSession({ plan }) {
  const anonId = getOrCreateAnonId();
  const res = await fetch(`${API_BASE}/api/billing/create-checkout-session`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ anonId, plan }),
  });
  if (!res.ok) throw new Error("Failed to start checkout");
  const data = await res.json();
  return data.url;
}

export async function requestRestoreLink({ email }) {
  const anonId = getOrCreateAnonId();
  const res = await fetch(`${API_BASE}/api/billing/restore-request`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ anonId, email }),
  });
  if (!res.ok) throw new Error("Failed to request restore link");
  return res.json();
}

export async function confirmRestore({ token }) {
  const anonId = getOrCreateAnonId();
  const res = await fetch(`${API_BASE}/api/billing/restore-confirm`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token, anonId }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Failed to restore premium");
  return data;
}

export async function createPortalSession() {
  const anonId = getOrCreateAnonId();
  const res = await fetch(`${API_BASE}/api/billing/portal-session`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ anonId }),
  });
  if (!res.ok) {
    // Status matters to the caller: a 404 here specifically means "premium
    // but no stripe_customer_id" (a grandfathered account), which the UI
    // treats as a normal, expected state rather than a real failure.
    const err = new Error("Failed to open billing portal");
    err.status = res.status;
    throw err;
  }
  const data = await res.json();
  return data.url;
}

/* --------- record archive --------- */
export async function recordArchiveGame({ gameNumber, puzzleDate, result, attempts, gameType = "movie" }) {
  if (__previewMode) return;
  const anonId = getOrCreateAnonId();
  if (!anonId) return;
  try {
    await fetch(`${API_BASE}/api/archive/record`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ anonId, gameNumber, puzzleDate, result, attempts, gameType }),
      keepalive: true,
    });
  } catch (err) {
    console.error("recordArchiveGame failed", err);
  }
}

export async function fetchAdminTVPuzzle({ date, gameNumber, adminKey }) {
  const params = new URLSearchParams();
  if (date) params.set("date", date);
  if (gameNumber) params.set("gameNumber", String(gameNumber));

  const res = await fetch(`${API_BASE}/api/admin/tv/puzzle?${params.toString()}`, {
    headers: { "x-admin-key": adminKey },
  });
  if (!res.ok) throw new Error(`Admin TV preview failed: ${res.status}`);
  return res.json();
}

export async function fetchAdminConnectionsPuzzle({ date, gameNumber, adminKey }) {
  const params = new URLSearchParams();
  if (date) params.set("date", date);
  if (gameNumber) params.set("gameNumber", String(gameNumber));

  const res = await fetch(`${API_BASE}/api/admin/connections/puzzle?${params.toString()}`, {
    headers: { "x-admin-key": adminKey },
  });
  if (!res.ok) throw new Error(`Admin Connections preview failed: ${res.status}`);
  return res.json();
}

export async function fetchBotPath(gameNumber, gameType = "movie", isHardMode = false) {
  const anonId = getOrCreateAnonId();
  const params = new URLSearchParams({ gameNumber: String(gameNumber), gameType });
  if (anonId) params.set("anonId", anonId);
  if (isHardMode) params.set("isHardMode", "true");
  const res = await fetch(`${API_BASE}/api/bot-path?${params.toString()}`);
  if (res.status === 403) {
    const body = await res.json().catch(() => ({}));
    const err = new Error("locked");
    err.locked = true; err.reason = body.reason;
    throw err;
  }
  if (!res.ok) throw new Error(`Failed to load bot path: ${res.status}`);
  const data = await res.json();
  return data.botPath;
}

/* --------- CastMe Connections --------- */

export async function fetchConnectionsPuzzle(day = "today") {
  const params = new URLSearchParams();
  params.set("day", day);
  const anonId = getOrCreateAnonId();
  if (anonId) params.set("anonId", anonId);
  const tz = getClientTimeZone();
  if (tz) params.set("tz", tz);
  const res = await fetch(`${API_BASE}/api/connections/puzzle?${params.toString()}`);
  if (res.status === 403) {
    const body = await res.json().catch(() => ({}));
    const err = new Error("locked");
    err.locked = true; err.reason = body.reason;
    throw err;
  }
  if (!res.ok) throw new Error(`Failed to load Connections puzzle: ${res.status}`);
  return res.json();
}

export async function submitConnectionsGuess({ gameNumber, tmdbActorIds }) {
  const res = await fetch(`${API_BASE}/api/connections/guess`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ gameNumber, tmdbActorIds }),
  });
  if (!res.ok) throw new Error(`Failed to submit guess: ${res.status}`);
  return res.json();
}

export async function revealConnectionsAll({ gameNumber, solvedMovieIds }) {
  const res = await fetch(`${API_BASE}/api/connections/reveal-all`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ gameNumber, solvedMovieIds }),
  });
  if (!res.ok) throw new Error(`Failed to reveal puzzle: ${res.status}`);
  return res.json();
}

export async function fetchConnectionsStats() {
  const anonId = getOrCreateAnonId();
  const res = await fetch(`${API_BASE}/api/connections/stats?anonId=${encodeURIComponent(anonId)}`);
  if (!res.ok) throw new Error(`Failed to load Connections stats: ${res.status}`);
  const data = await res.json();
  return data.stats;
}

export async function recordConnectionsArchiveGame({ gameNumber, puzzleDate, result, mistakes }) {
  if (__previewMode) return;
  const anonId = getOrCreateAnonId();
  if (!anonId) return;
  try {
    await fetch(`${API_BASE}/api/connections/archive/record`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ anonId, gameNumber, puzzleDate, result, mistakes }),
      keepalive: true,
    });
  } catch (err) {
    console.error("recordConnectionsArchiveGame failed", err);
  }
}

export async function applyConnectionsResult({ result, mistakes, gameNumber, solveOrder }) {
  if (__previewMode) return null;
  const anonId = getOrCreateAnonId();
  if (!anonId) return null;
  try {
    const res = await fetch(`${API_BASE}/api/connections/stats/apply-result`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ anonId, result, mistakes, gameNumber, solveOrder }),
    });
    if (!res.ok) {
      console.error("applyConnectionsResult failed", res.status);
      return null;
    }
    const data = await res.json().catch(() => null);
    return data?.stats || null;
  } catch (err) {
    console.error("applyConnectionsResult error", err);
    return null;
  }
}

export async function fetchConnectionsArchive() {
  const res = await fetch(`${API_BASE}/api/connections/archive`);
  if (!res.ok) throw new Error(`Failed to load Connections archive: ${res.status}`);
  return res.json(); // array of { gameNumber, date }
}

/* --------- Six Degrees of CastMe --------- */

export async function fetchAdminSixDegreesPuzzle({ date, gameNumber, adminKey }) {
  const params = new URLSearchParams();
  if (date) params.set("date", date);
  if (gameNumber) params.set("gameNumber", String(gameNumber));

  const res = await fetch(`${API_BASE}/api/admin/six-degrees/puzzle?${params.toString()}`, {
    headers: { "x-admin-key": adminKey },
  });
  if (!res.ok) throw new Error(`Admin Six Degrees preview failed: ${res.status}`);
  return res.json();
}

export async function fetchSixDegreesPuzzle(day = "today") {
  const params = new URLSearchParams();
  params.set("day", day);
  const anonId = getOrCreateAnonId();
  if (anonId) params.set("anonId", anonId);
  const tz = getClientTimeZone();
  if (tz) params.set("tz", tz);
  const res = await fetch(`${API_BASE}/api/six-degrees/puzzle?${params.toString()}`);
  if (res.status === 403) {
    const body = await res.json().catch(() => ({}));
    const err = new Error("locked");
    err.locked = true; err.reason = body.reason;
    throw err;
  }
  if (!res.ok) throw new Error(`Failed to load Six Degrees puzzle: ${res.status}`);
  return res.json();
}

export async function searchSixDegreesFilms(actorId, query) {
  const q = query.trim();
  if (!q) return [];
  const params = new URLSearchParams({ actorId: String(actorId), query: q });
  const res = await fetch(`${API_BASE}/api/six-degrees/search-films?${params.toString()}`);
  if (!res.ok) return [];
  return res.json();
}

// Easy mode: the actor's full browsable filmography (no query needed),
// sorted by popularity server-side.
export async function listSixDegreesFilms(actorId) {
  const params = new URLSearchParams({ actorId: String(actorId), list: "true" });
  const res = await fetch(`${API_BASE}/api/six-degrees/search-films?${params.toString()}`);
  if (!res.ok) return [];
  return res.json();
}

export async function fetchSixDegreesFilmCast(actorId, filmId, gameNumber) {
  const anonId = getOrCreateAnonId();
  const params = new URLSearchParams({ actorId: String(actorId), filmId: String(filmId) });
  if (anonId) params.set("anonId", anonId);
  if (gameNumber) params.set("gameNumber", String(gameNumber));
  const res = await fetch(`${API_BASE}/api/six-degrees/film-cast?${params.toString()}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || "Failed to load film cast");
    throw err;
  }
  return data; // { filmTitle, cast: [{ tmdbActorId, name }] }
}

export async function validateSixDegreesLink({ fromActorId, filmId, toActorId }) {
  const res = await fetch(`${API_BASE}/api/six-degrees/validate-link`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fromActorId, filmId, toActorId }),
  });
  if (!res.ok) throw new Error(`Failed to validate link: ${res.status}`);
  return res.json(); // { valid, filmTitle?, toActorName? }
}

export async function fetchSixDegreesHint({ gameNumber, currentActorId }) {
  const res = await fetch(`${API_BASE}/api/six-degrees/hint`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ gameNumber, currentActorId }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Failed to get hint");
  return data; // { film: {tmdbId, name}, actor: {tmdbId, name} }
}

export async function applySixDegreesResult({ gameNumber, path, invalidAttempts, hintsUsed }) {
  if (__previewMode) return null;
  const anonId = getOrCreateAnonId();
  if (!anonId) return null;
  try {
    const res = await fetch(`${API_BASE}/api/six-degrees/apply-result`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ anonId, gameNumber, path, invalidAttempts, hintsUsed }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      console.error("applySixDegreesResult failed", res.status, data?.error);
      return null;
    }
    return data; // { stats, grading, attemptNumber, isNewBest }
  } catch (err) {
    console.error("applySixDegreesResult error", err);
    return null;
  }
}

export async function fetchSixDegreesAttempts(gameNumber) {
  const anonId = getOrCreateAnonId();
  if (!anonId) return [];
  try {
    const params = new URLSearchParams({ anonId, gameNumber: String(gameNumber) });
    const res = await fetch(`${API_BASE}/api/six-degrees/attempts?${params.toString()}`);
    if (!res.ok) return [];
    const data = await res.json();
    return data.attempts || [];
  } catch (err) {
    console.error("fetchSixDegreesAttempts error", err);
    return [];
  }
}

export async function fetchSixDegreesStats() {
  const anonId = getOrCreateAnonId();
  const res = await fetch(`${API_BASE}/api/six-degrees/stats?anonId=${encodeURIComponent(anonId)}`);
  if (!res.ok) throw new Error(`Failed to load Six Degrees stats: ${res.status}`);
  const data = await res.json();
  return data.stats;
}

export async function fetchSixDegreesArchive() {
  const res = await fetch(`${API_BASE}/api/six-degrees/archive`);
  if (!res.ok) throw new Error(`Failed to load Six Degrees archive: ${res.status}`);
  return res.json(); // array of { gameNumber, date, startActorName, endActorName }
}

export async function recordSixDegreesArchiveGame({ gameNumber, puzzleDate, degreesUsed, hintsUsed, invalidAttempts, efficiencyScore }) {
  if (__previewMode) return;
  const anonId = getOrCreateAnonId();
  if (!anonId) return;
  try {
    await fetch(`${API_BASE}/api/six-degrees/archive/record`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ anonId, gameNumber, puzzleDate, degreesUsed, hintsUsed, invalidAttempts, efficiencyScore }),
      keepalive: true,
    });
  } catch (err) {
    console.error("recordSixDegreesArchiveGame failed", err);
  }
}

export async function fetchSixDegreesInterest(isAdmin = false) {
  const anonId = getOrCreateAnonId();
  try {
    const params = new URLSearchParams({ anonId: anonId || "" });
    if (isAdmin) params.set("admin", "1");
    const res = await fetch(`${API_BASE}/api/six-degrees/interest?${params.toString()}`);
    if (!res.ok) return null;
    return res.json(); // { hasVoted, vote, [totalVotes, yesVotes, target if isAdmin] }
  } catch (err) {
    console.error("fetchSixDegreesInterest failed", err);
    return null;
  }
}

export async function voteSixDegreesInterest(vote = "yes", isAdmin = false) {
  const anonId = getOrCreateAnonId();
  if (!anonId) return null;
  try {
    const res = await fetch(`${API_BASE}/api/six-degrees/interest`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ anonId, vote, admin: isAdmin }),
    });
    if (!res.ok) return null;
    return res.json(); // { hasVoted, vote, [totalVotes, yesVotes, target if isAdmin] }
  } catch (err) {
    console.error("voteSixDegreesInterest failed", err);
    return null;
  }
}

export async function fetchFeedback() {
  const anonId = getOrCreateAnonId();
  try {
    const params = new URLSearchParams({ anonId: anonId || "" });
    const res = await fetch(`${API_BASE}/api/feedback?${params.toString()}`);
    if (!res.ok) return null;
    return res.json(); // { suggestions: [{ id, text, createdAt, votes, hasVoted }] }
  } catch (err) {
    console.error("fetchFeedback failed", err);
    return null;
  }
}

export async function submitFeedback(text) {
  const anonId = getOrCreateAnonId();
  if (!anonId) return null;
  const res = await fetch(`${API_BASE}/api/feedback`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ anonId, text }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Failed to submit feedback");
  return data;
}

export async function voteFeedback(id, value = 1) {
  const anonId = getOrCreateAnonId();
  if (!anonId) return null;
  try {
    const res = await fetch(`${API_BASE}/api/feedback/${id}/vote`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ anonId, value }),
    });
    if (!res.ok) return null;
    return res.json(); // { myVote: 1 | -1 | 0 }
  } catch (err) {
    console.error("voteFeedback failed", err);
    return null;
  }
}