// cron/dailyReminder.js — fires every hour, sends push + email reminders to
// subscribers where it's currently 9am in their own timezone. Kept as one
// job (one DB pass, one timezone filter) rather than split into two
// cron.schedule registrations — push and email are two sends within the
// same scheduled pass, not two independent schedules.
const cron = require("node-cron");
const supabase = require("../lib/supabaseClient");
const webpush = require("../lib/webpushClient");
const resend = require("../lib/resendClient");
const { isLocalHour } = require("../lib/isLocalHour");

function start() {
  cron.schedule("0 * * * *", async () => {
    try {
      const { data: subs, error } = await supabase
        .from("push_subscriptions")
        .select("*");

      if (error || !subs?.length) return;

      // Filter to only subs where it's currently 9am in their timezone
      const toSend = subs.filter((sub) => isLocalHour(sub.timezone, 9));

      if (toSend.length) {
        const payload = JSON.stringify({
          title: "CastMe 🎬",
          body: "Today's puzzle is ready. Keep your streak alive.",
          url: "https://castme.wtf",
        });

        const results = await Promise.allSettled(
          toSend.map((sub) =>
            webpush.sendNotification(
              {
                endpoint: sub.endpoint,
                keys: { p256dh: sub.p256dh, auth: sub.auth },
              },
              payload
            )
          )
        );

        const expired = toSend.filter(
          (_, i) =>
            results[i].status === "rejected" &&
            results[i].reason?.statusCode === 410
        );
        if (expired.length > 0) {
          await supabase
            .from("push_subscriptions")
            .delete()
            .in("endpoint", expired.map((s) => s.endpoint));
        }

        console.log(`[push] Sent to ${results.filter((r) => r.status === "fulfilled").length}/${toSend.length} subscribers at 9am local`);
      }

      // --- Email reminders ---
      try {
        const { data: emailSubs } = await supabase
          .from("email_subscribers")
          .select("email, timezone")
          .eq("active", true);

        if (emailSubs?.length) {
          const emailsToSend = emailSubs.filter((sub) => isLocalHour(sub.timezone, 9));

          await Promise.allSettled(
            emailsToSend.map((sub) =>
              resend.emails.send({
                from: "CastMe <noreply@castme.wtf>",
                to: sub.email,
                subject: "Today's puzzle is ready 🎬",
                html: `
                  <div style="font-family: sans-serif; max-width: 480px; margin: 0 auto; padding: 24px; background: #0f172a; color: #e5e7eb; border-radius: 12px;">
                    <h2 style="margin: 0 0 12px; color: #fff;">Today's CastMe puzzle is live 🎬</h2>
                    <p style="opacity: 0.8; line-height: 1.6;">A new cast is waiting. Can you name the movie?</p>
                    <a href="https://castme.wtf" style="display: inline-block; margin-top: 20px; padding: 12px 24px; background: #6366f1; color: #fff; border-radius: 999px; text-decoration: none; font-weight: 700;">Play now →</a>
                    <p style="margin-top: 24px; font-size: 12px; opacity: 0.4;"><a href="https://castme.wtf/unsubscribe?email=${encodeURIComponent(sub.email)}" style="color: inherit;">Unsubscribe</a></p>
                  </div>
                `,
              })
            )
          );
          console.log(`[email] Sent to ${emailsToSend.length} subscribers at 9am local`);
        }
      } catch (emailErr) {
        console.error("[email] cron send error:", emailErr);
      }
    } catch (err) {
      console.error("[push] Cron error:", err);
    }
  });
}

module.exports = { start };
