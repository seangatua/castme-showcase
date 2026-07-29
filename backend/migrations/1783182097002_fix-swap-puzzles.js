// Retroactive migration for backend/scripts/fix_swap_puzzles.sql,
// already applied against production — see migrations/README.md.
exports.up = (pgm) => {
  pgm.sql(`
-- Fixes swap_puzzles / swap_tv_puzzles so bot_path travels with the puzzle
-- it belongs to. The original versions only swapped movie_id / show_id,
-- leaving a stale bot_path (computed for the OLD movie) attached to the
-- game_number — which is exactly what happened to games #215/#216.

CREATE OR REPLACE FUNCTION public.swap_puzzles(a integer, b integer)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  bp_a jsonb;
  bp_b jsonb;
BEGIN
  SELECT bot_path INTO bp_a FROM puzzles WHERE game_number = a;
  SELECT bot_path INTO bp_b FROM puzzles WHERE game_number = b;

  UPDATE puzzles
  SET
    movie_id = CASE
      WHEN game_number = a THEN (SELECT movie_id FROM puzzles WHERE game_number = b)
      WHEN game_number = b THEN (SELECT movie_id FROM puzzles WHERE game_number = a)
    END,
    bot_path = CASE
      WHEN game_number = a THEN
        CASE WHEN bp_b IS NULL THEN NULL ELSE jsonb_set(bp_b, '{gameNumber}', to_jsonb(a)) END
      WHEN game_number = b THEN
        CASE WHEN bp_a IS NULL THEN NULL ELSE jsonb_set(bp_a, '{gameNumber}', to_jsonb(b)) END
    END
  WHERE game_number IN (a, b);
END;
$function$;

CREATE OR REPLACE FUNCTION public.swap_tv_puzzles(a integer, b integer)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  show_a INT;
  show_b INT;
  bp_a jsonb;
  bp_b jsonb;
BEGIN
  IF a IS NULL OR b IS NULL OR a = b THEN
    RAISE EXCEPTION 'Need two different game numbers';
  END IF;

  SELECT show_id, bot_path INTO show_a, bp_a FROM tv_puzzles WHERE game_number = a;
  SELECT show_id, bot_path INTO show_b, bp_b FROM tv_puzzles WHERE game_number = b;

  IF show_a IS NULL OR show_b IS NULL THEN
    RAISE EXCEPTION 'Could not find both TV puzzles';
  END IF;

  UPDATE tv_puzzles
  SET
    show_id = CASE
      WHEN game_number = a THEN show_b
      WHEN game_number = b THEN show_a
    END,
    bot_path = CASE
      WHEN game_number = a THEN
        CASE WHEN bp_b IS NULL THEN NULL ELSE jsonb_set(bp_b, '{gameNumber}', to_jsonb(a)) END
      WHEN game_number = b THEN
        CASE WHEN bp_a IS NULL THEN NULL ELSE jsonb_set(bp_a, '{gameNumber}', to_jsonb(b)) END
    END
  WHERE game_number IN (a, b);
END;
$function$;
  `);
};

exports.down = (pgm) => {
  // No down migration for retroactively-adopted history — see README.
};
