// Adds avg_cast_popularity to difficulty_data() — the star power of the
// puzzle's own revealed cast (top 8 billed actors w/ known TMDB popularity),
// as opposed to popularity_score which is the MOVIE/SHOW's own trending
// score. A movie can trend low (Ocean's Eleven, an older title) while its
// cast (Clooney/Pitt/Damon/Roberts) is extremely recognizable — the game is
// guess-from-actor-photos, so cast fame is the more relevant difficulty
// signal. DifficultyPredictor.jsx blends both (see its regression) rather
// than replacing one with the other outright, since backtesting showed the
// combined model fits real historical difficulty scores better (R² ~0.28)
// than either signal alone (movie-only ~0.24, cast-only ~0.18).
exports.up = (pgm) => {
  pgm.sql(`
DROP FUNCTION IF EXISTS public.difficulty_data();
CREATE FUNCTION public.difficulty_data()
RETURNS TABLE(
  game_type text,
  game_number integer,
  puzzle_date date,
  title text,
  year integer,
  popularity_score numeric,
  avg_cast_popularity numeric,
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
  ),
  movie_cast_pop AS (
    SELECT movie_id, AVG(popularity) AS avg_cast_popularity
    FROM (
      SELECT mc.movie_id, afc.popularity,
             ROW_NUMBER() OVER (PARTITION BY mc.movie_id ORDER BY mc.order_index) AS rn
      FROM movie_cast mc
      JOIN actor_filmography_cache afc
        ON afc.tmdb_actor_id = mc.tmdb_actor_id AND afc.popularity IS NOT NULL
    ) ranked
    WHERE rn <= 8
    GROUP BY movie_id
  ),
  tv_cast_pop AS (
    SELECT show_id, AVG(popularity) AS avg_cast_popularity
    FROM (
      SELECT tc.show_id, afc.popularity,
             ROW_NUMBER() OVER (PARTITION BY tc.show_id ORDER BY tc.order_index) AS rn
      FROM tv_show_cast tc
      JOIN actor_filmography_cache afc
        ON afc.tmdb_actor_id = tc.tmdb_actor_id AND afc.popularity IS NOT NULL
    ) ranked
    WHERE rn <= 8
    GROUP BY show_id
  )
  SELECT 'movie'::text AS game_type, p.game_number, p.puzzle_date, m.title, m.year,
         m.popularity_score, mcp.avg_cast_popularity,
         COALESCE(ms.total_players, 0), COALESCE(ms.wins, 0), ms.avg_attempts_on_wins, COALESCE(ms.first_guess_wins, 0)
  FROM puzzles p
  JOIN movies m ON m.id = p.movie_id
  LEFT JOIN movie_stats ms ON ms.game_number = p.game_number
  LEFT JOIN movie_cast_pop mcp ON mcp.movie_id = p.movie_id
  WHERE p.puzzle_date <= CURRENT_DATE + INTERVAL '60 days'
  UNION ALL
  SELECT 'tv'::text, p.game_number, p.puzzle_date, s.title, s.year,
         s.popularity_score, tcp.avg_cast_popularity,
         COALESCE(ts.total_players, 0), COALESCE(ts.wins, 0), ts.avg_attempts_on_wins, COALESCE(ts.first_guess_wins, 0)
  FROM tv_puzzles p
  JOIN tv_shows s ON s.id = p.show_id
  LEFT JOIN tv_stats ts ON ts.game_number = p.game_number
  LEFT JOIN tv_cast_pop tcp ON tcp.show_id = p.show_id
  WHERE p.puzzle_date <= CURRENT_DATE + INTERVAL '60 days'
  ORDER BY game_number DESC, game_type;
$function$;
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
DROP FUNCTION IF EXISTS public.difficulty_data();
CREATE FUNCTION public.difficulty_data()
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
