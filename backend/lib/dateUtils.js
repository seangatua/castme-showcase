// lib/dateUtils.js
const { formatInTimeZone } = require("date-fns-tz");

function isWithinFreeWindow(puzzleDateStr, days = 2) {
  const d = new Date(puzzleDateStr + "T00:00:00Z");
  // Truncate to midnight UTC first, then step back `days` full calendar
  // days -- comparing against the raw current time (as this used to)
  // carries today's time-of-day into the cutoff, so a puzzle from exactly
  // `days` calendar days ago reads as "too old" for all but the few
  // seconds right after UTC midnight. This makes the cutoff calendar-day
  // based instead: `days=2` means today, yesterday, AND the day before are
  // all free, matching "last 2 days of archive" everywhere this is described.
  const cutoff = new Date();
  cutoff.setUTCHours(0, 0, 0, 0);
  cutoff.setUTCDate(cutoff.getUTCDate() - days);
  return d >= cutoff;
}

// ---------- date helpers (formatInTimeZone) ----------

function zonedTodayYYYYMMDD(tz) {
  try {
    const nowUtc = new Date(); // trusted server time
    // Format server UTC "now" as local date in tz
    return formatInTimeZone(nowUtc, tz, "yyyy-MM-dd");
  } catch (e) {
    console.warn("[zonedTodayYYYYMMDD] invalid tz, falling back", tz, e?.message);
    // Fallback to server-local date string
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${dd}`;
  }
}

function addZonedDays(dateStr, tz, delta) {
  try {
    // Interpret dateStr as midnight in tz, then add delta days.
    // Build a Date from dateStr in tz by formatting that dateStr at UTC midnight
    // and using formatInTimeZone to move forward/back by days via a plain Date increment.
    // We can approximate by creating a Date from dateStr, adding delta days,
    // and formatting that in tz. Since we only need YYYY-MM-DD, this is fine.
    const base = new Date(`${dateStr}T00:00:00Z`);
    const adjusted = new Date(base);
    adjusted.setUTCDate(adjusted.getUTCDate() + delta);
    return formatInTimeZone(adjusted, tz, "yyyy-MM-dd");
  } catch (e) {
    console.warn("[addZonedDays] invalid tz/date, falling back", { dateStr, tz, delta }, e?.message);
    const d = new Date(`${dateStr}T00:00:00`);
    d.setDate(d.getDate() + delta);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${dd}`;
  }
}

module.exports = { isWithinFreeWindow, zonedTodayYYYYMMDD, addZonedDays };
