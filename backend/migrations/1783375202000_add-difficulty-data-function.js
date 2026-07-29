// Retroactive migration for backend/scripts/add_difficulty_data_function.sql,
// already applied against production — see migrations/README.md.
exports.up = (pgm) => {
  pgm.sql(`
-- Replaces the hardcoded, months-stale HISTORICAL/ALL_PUZZLES arrays in
-- DifficultyPredictor.jsx with a live aggregation over real player_games /
-- tv_player_games data, joined against every seeded puzzle (past and future,
-- since puzzles are pre-generated far ahead via PUZZLE_HORIZON_DAYS).
-- Hard Mode games are excluded from movie stats since they have a different
-- guess count/actor count and would skew avg_attempts_on_wins / first_guess_wins.
CREATE OR REPLACE FUNCTION public.difficulty_data()
RETURNS TABLE(
  game_type text,
  game_number integer,
  puzzle_date date,
  title text,
  year integer,
  popularity_score numeric,
  total_players bigint,
  wins bigint,
  avg_attempts_on_wins numeric,
  first_guess_wins bigint
)
LANGUAGE sql
AS $function$
  WITH movie_stats AS (
    SELECT game_number,
           COUNT(*) AS total_players,
           COUNT(*) FILTER (WHERE result = 'win') AS wins,
           ROUND(AVG(attempts) FILTER (WHERE result = 'win'), 2) AS avg_attempts_on_wins,
           COUNT(*) FILTER (WHERE result = 'win' AND attempts = 1) AS first_guess_wins
    FROM player_games
    WHERE is_hard_mode IS NOT TRUE
    GROUP BY game_number
  ),
  tv_stats AS (
    SELECT game_number,
           COUNT(*) AS total_players,
           COUNT(*) FILTER (WHERE result = 'win') AS wins,
           ROUND(AVG(attempts) FILTER (WHERE result = 'win'), 2) AS avg_attempts_on_wins,
           COUNT(*) FILTER (WHERE result = 'win' AND attempts = 1) AS first_guess_wins
    FROM tv_player_games
    GROUP BY game_number
  )
  SELECT 'movie'::text AS game_type, p.game_number, p.puzzle_date, m.title, m.year, m.popularity_score,
         COALESCE(ms.total_players, 0), COALESCE(ms.wins, 0), ms.avg_attempts_on_wins, COALESCE(ms.first_guess_wins, 0)
  FROM puzzles p
  JOIN movies m ON m.id = p.movie_id
  LEFT JOIN movie_stats ms ON ms.game_number = p.game_number
  WHERE p.puzzle_date <= CURRENT_DATE + INTERVAL '60 days'
  UNION ALL
  SELECT 'tv'::text, p.game_number, p.puzzle_date, s.title, s.year, s.popularity_score,
         COALESCE(ts.total_players, 0), COALESCE(ts.wins, 0), ts.avg_attempts_on_wins, COALESCE(ts.first_guess_wins, 0)
  FROM tv_puzzles p
  JOIN tv_shows s ON s.id = p.show_id
  LEFT JOIN tv_stats ts ON ts.game_number = p.game_number
  WHERE p.puzzle_date <= CURRENT_DATE + INTERVAL '60 days'
  ORDER BY game_number DESC, game_type;
$function$;
  `);
};

exports.down = (pgm) => {
  // No down migration for retroactively-adopted history — see README.
};
