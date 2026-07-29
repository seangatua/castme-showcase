const fs = require("fs");
const path = require("path");
const { seededShuffle } = require("../seededShuffle");

// The frontend's seededShuffle (frontend/src/gameHelpers.js) drives Hard
// Mode's actor subset in real gameplay. This backend copy MUST behave
// identically, or the live bot solver (lib/botPathResolver.js) computes
// Hard Mode's path against a different 3-actor subset than the one the
// player actually saw -- silently reintroducing the exact bug live compute
// is meant to fix. Verified by actually eval'ing the real frontend source
// and comparing live outputs (not a hand-copied guess, and not a plain
// toString() text diff -- V8 re-serializes parenthesized expressions
// slightly differently than the source, which is cosmetic, not
// behavioral, and produces false-positive diffs).

function loadFrontendSeededShuffle() {
  const frontendPath = path.join(__dirname, "../../../frontend/src/gameHelpers.js");
  const frontendSource = fs.readFileSync(frontendPath, "utf8");
  const match = frontendSource.match(/export function seededShuffle\(arr, seed\) \{[\s\S]*?\n\}/);
  if (!match) throw new Error("Could not find seededShuffle in frontend/src/gameHelpers.js");
  const body = match[0].replace("export function", "function");
  // eslint-disable-next-line no-new-func -- deliberately evaluating the
  // real frontend source so behavior is checked against ground truth, not
  // a hand-copied guess at what it does.
  return new Function(`${body}; return seededShuffle;`)();
}

describe("seededShuffle — frontend/backend parity", () => {
  test("behavioral parity — output matches the real frontend implementation, not just a hand-copy", () => {
    const frontendSeededShuffle = loadFrontendSeededShuffle();
    const arr = ["a", "b", "c", "d", "e", "f"];
    // Real production game numbers plus a spread of others -- if these ever
    // diverge, Hard Mode's live actor selection has silently drifted from
    // what players actually see.
    for (const seed of [1, 105, 226, 1268, 0, -5, 999999]) {
      expect(seededShuffle(arr, seed)).toEqual(frontendSeededShuffle([...arr], seed));
    }
  });

  test("edge cases — empty array, single element, large seed wraparound", () => {
    expect(seededShuffle([], 42)).toEqual([]);
    expect(seededShuffle(["only"], 42)).toEqual(["only"]);
    expect(() => seededShuffle(["a", "b", "c"], 2 ** 40)).not.toThrow();
  });

  test("does not mutate the input array", () => {
    const arr = [1, 2, 3, 4, 5];
    const copy = [...arr];
    seededShuffle(arr, 7);
    expect(arr).toEqual(copy);
  });
});
