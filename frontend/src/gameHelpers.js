export function seededShuffle(arr, seed) {
  const a = [...arr];
  let s = seed;
  for (let i = a.length - 1; i > 0; i--) {
    s = (s * 1664525 + 1013904223) & 0xffffffff;
    const j = Math.abs(s) % (i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export const GENERIC_CHARS = new Set(["self","himself","herself","narrator","host","man","woman","boy","girl","waiter","waitress","nurse","doctor","bartender","cop","guard","reporter","guest","extra","various"]);
export function cleanCharacter(name) {
  let s = String(name || "").trim();
  if (!s) return null;
  s = s.replace(/\s*\((voice|uncredited|cameo)[^)]*\)\s*/gi, "").trim(); // keep "Woody", drop "(voice)"
  if (!s) return null;
  if (s.includes("#")) return null;                  // "Thug #2"
  if (GENERIC_CHARS.has(s.toLowerCase())) return null; // bare generic roles
  return s;
}
