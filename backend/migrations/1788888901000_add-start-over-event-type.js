// Adds "start_over" (Six Degrees mid-game restart, for players stuck on
// today's puzzle, and post-game restart for a better score) to the events
// table's event_type CHECK constraint. Same silent-failure trap as
// 1788888890000: any trackEvent() call with an event_type not in this list
// gets rejected by Postgres server-side, but the frontend's fetch never
// checks res.ok, so it fails invisibly.
exports.up = (pgm) => {
  pgm.sql(`
ALTER TABLE events DROP CONSTRAINT IF EXISTS events_event_type_check;
ALTER TABLE events ADD CONSTRAINT events_event_type_check CHECK (event_type = ANY (ARRAY[
  'loaded'::text,
  'guess'::text,
  'solved'::text,
  'failed'::text,
  'share'::text,
  'share_twitter'::text,
  'share_native'::text,
  'share_clipboard'::text,
  'share_clipboard_image'::text,
  'premium_modal_viewed'::text,
  'premium_plan_clicked'::text,
  'premium_checkout_started'::text,
  'premium_checkout_failed'::text,
  'start_over'::text
]));
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
ALTER TABLE events DROP CONSTRAINT IF EXISTS events_event_type_check;
ALTER TABLE events ADD CONSTRAINT events_event_type_check CHECK (event_type = ANY (ARRAY[
  'loaded'::text,
  'guess'::text,
  'solved'::text,
  'failed'::text,
  'share'::text,
  'share_twitter'::text,
  'share_native'::text,
  'share_clipboard'::text,
  'share_clipboard_image'::text,
  'premium_modal_viewed'::text,
  'premium_plan_clicked'::text,
  'premium_checkout_started'::text,
  'premium_checkout_failed'::text
]));
  `);
};
