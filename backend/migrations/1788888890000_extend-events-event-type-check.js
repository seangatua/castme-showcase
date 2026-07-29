// The events table's event_type CHECK constraint only ever allowed
// ('loaded','guess','solved','failed','share') — a real, previously-silent
// bug: every trackEvent("share_twitter"/"share_native"/"share_clipboard"/
// "share_clipboard_image", ...) call in the frontend has been rejected at
// insert time ever since those channel-specific share events were added
// (confirmed live: only the literal "share" has ever actually landed in
// the table, 95 rows, vs zero rows for any of the 4 specific channels).
// This failed silently end-to-end: Supabase logs the constraint violation
// server-side, but trackEvent()'s fetch doesn't check res.ok, so the
// frontend never even logs an error — nobody would have noticed without
// directly querying distinct event_type values.
//
// This migration also adds the new premium-funnel events (added alongside
// this fix) needed to see whether people ever reach/click through the
// paywall at all: premium_modal_viewed, premium_plan_clicked,
// premium_checkout_started, premium_checkout_failed.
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
  'premium_checkout_failed'::text
]));
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
ALTER TABLE events DROP CONSTRAINT IF EXISTS events_event_type_check;
ALTER TABLE events ADD CONSTRAINT events_event_type_check CHECK (event_type = ANY (ARRAY[
  'loaded'::text, 'guess'::text, 'solved'::text, 'failed'::text, 'share'::text
]));
  `);
};
