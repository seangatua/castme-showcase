// lib/seededShuffle.js — verbatim CommonJS port of frontend/src/gameHelpers.js
// (lines 1-10). MUST stay byte-identical in behavior — Hard Mode's live bot
// path depends on computing the exact same 3-actor subset the player saw.
// See lib/__tests__/seededShuffle.test.js.
function seededShuffle(arr, seed) {
  const a = [...arr];
  let s = seed;
  for (let i = a.length - 1; i > 0; i--) {
    s = (s * 1664525 + 1013904223) & 0xffffffff;
    const j = Math.abs(s) % (i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

module.exports = { seededShuffle };
