// lib/isLocalHour.js — dedupes the "is it currently this hour in this
// timezone" check the daily-reminder cron previously repeated once for
// push subscribers and once for email subscribers.
function isLocalHour(timezone, targetHour) {
  try {
    const tz = timezone || "UTC";
    const hour = Number(
      new Intl.DateTimeFormat("en-US", {
        timeZone: tz,
        hour: "numeric",
        hour12: false,
      }).format(new Date())
    );
    return hour === targetHour;
  } catch {
    return false;
  }
}

module.exports = { isLocalHour };
