# Timezone-based puzzle selection

- Client sends `tz` as an IANA timezone string (e.g., `America/New_York`) in requests.
- Server uses a trusted `now = new Date()` and converts that to the local date in `tz`.
- The puzzle picked is `puzzles.puzzle_date = localDateString`.
- For `day=yesterday`, subtract one day in that timezone from the computed local date.

Hardening suggestions:
- Validate `tz` against the IANA tz database list; fall back to server default if invalid.
- Optionally augment/override tz using IP geolocation (e.g., Cloudflare `cf-timezone`, MaxMind, or an external API).
- Rate-limit `/api/puzzle` and log anomalies (e.g., rapid tz changes from same anonId/IP).