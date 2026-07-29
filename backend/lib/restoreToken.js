// lib/restoreToken.js
const crypto = require("crypto");

const RESTORE_TOKEN_TTL_MS = 15 * 60 * 1000;

function signRestoreToken(email) {
  const payload = Buffer.from(
    JSON.stringify({ email, exp: Date.now() + RESTORE_TOKEN_TTL_MS })
  ).toString("base64url");
  const sig = crypto
    .createHmac("sha256", process.env.RESTORE_TOKEN_SECRET)
    .update(payload)
    .digest("base64url");
  return `${payload}.${sig}`;
}

function verifyRestoreToken(token) {
  const [payload, sig] = String(token || "").split(".");
  if (!payload || !sig) throw new Error("Malformed token");
  const expected = crypto
    .createHmac("sha256", process.env.RESTORE_TOKEN_SECRET)
    .update(payload)
    .digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new Error("Bad signature");
  }
  const data = JSON.parse(Buffer.from(payload, "base64url").toString());
  if (Date.now() > data.exp) throw new Error("Expired");
  return data; // { email, exp }
}

module.exports = { signRestoreToken, verifyRestoreToken };
