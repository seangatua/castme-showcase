// lib/webpushClient.js
const webpush = require("web-push");

webpush.setVapidDetails(
  "mailto:contact@castme.wtf",
  process.env.VAPID_PUBLIC_KEY,
  process.env.VAPID_PRIVATE_KEY
);

module.exports = webpush;
