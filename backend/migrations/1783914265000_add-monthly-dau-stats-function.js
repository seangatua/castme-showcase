// Powers the analytics dashboard's "Monthly DAU summary" cards (Total,
// Movies, TV Shows, Connections) with a real full-history SQL aggregation
// instead of a client-side calc over a 60-day-capped raw events fetch —
// months before that window could never appear no matter how the fetch
// was paginated. viewer_tz converts created_at (stored UTC) into the
// admin's own browser timezone before truncating to day/month, matching
// the rest of the dashboard's "day means the viewer's own local day" rule
// (see AnalyticsDashboard.jsx's toLocalDateYMD) — a plain DATE_TRUNC here
// would silently aggregate in the DB's session timezone (UTC) instead.
exports.up = (pgm) => {
  pgm.sql(`
CREATE OR REPLACE FUNCTION public.monthly_dau_stats(viewer_tz text DEFAULT 'UTC')
RETURNS TABLE(
  game_type text,
  month date,
  avg_dau numeric,
  peak_dau bigint,
  min_dau bigint,
  days_with_activity bigint
)
LANGUAGE sql
AS $function$
  WITH qualifying AS (
    SELECT
      anon_id,
      (created_at AT TIME ZONE viewer_tz) AS local_ts,
      COALESCE(NULLIF(meta->>'gameType', ''), 'movie') AS game_type
    FROM events
    WHERE event_type IN ('loaded', 'guess', 'solved', 'failed')
      AND anon_id IS NOT NULL
  ),
  daily_by_type AS (
    SELECT game_type, DATE_TRUNC('day', local_ts) AS day, COUNT(DISTINCT anon_id) AS dau
    FROM qualifying
    GROUP BY game_type, DATE_TRUNC('day', local_ts)
  ),
  daily_total AS (
    SELECT 'total'::text AS game_type, DATE_TRUNC('day', local_ts) AS day, COUNT(DISTINCT anon_id) AS dau
    FROM qualifying
    GROUP BY DATE_TRUNC('day', local_ts)
  )
  SELECT game_type, DATE_TRUNC('month', day)::date AS month,
         ROUND(AVG(dau), 1), MAX(dau), MIN(dau), COUNT(*)
  FROM (SELECT * FROM daily_by_type UNION ALL SELECT * FROM daily_total) combined
  GROUP BY game_type, DATE_TRUNC('month', day)
  ORDER BY game_type, month;
$function$;
  `);
};

exports.down = (pgm) => {
  pgm.sql(`DROP FUNCTION IF EXISTS public.monthly_dau_stats(text);`);
};
