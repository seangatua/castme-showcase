const { decodeShareCode } = require("../shareCode");

const AUTO = { type: "auto" }; // auto-revealed actor during progression (neutral gray)
const G = { type: "green" }; // completion row only (celebratory, never during progression)
const A = { type: "amber" };
const GOLD = { type: "gold" };

describe("decodeShareCode", () => {
  test("decodes a movie-prefixed legacy code", () => {
    expect(decodeShareCode("mv-224-123000")).toEqual({
      gameType: "mv",
      gameNum: "224",
      format: "legacy",
      marks: [1, 2, 3, 0, 0, 0],
    });
  });

  test("decodes a tv-prefixed legacy code", () => {
    expect(decodeShareCode("tv-110-200000")).toEqual({
      gameType: "tv",
      gameNum: "110",
      format: "legacy",
      marks: [2, 0, 0, 0, 0, 0],
    });
  });

  test("defaults to movie for a legacy code with no prefix", () => {
    expect(decodeShareCode("224-123000")).toEqual({
      gameType: "mv",
      gameNum: "224",
      format: "legacy",
      marks: [1, 2, 3, 0, 0, 0],
    });
  });

  test("decodes a connections-prefixed code", () => {
    expect(decodeShareCode("cx-12-1-1-4-1234123421134444")).toEqual({
      gameType: "cx",
      gameNum: "12",
      format: "cx",
      won: true,
      mistakes: 1,
      solvedCount: 4,
      rows: [
        [1, 2, 3, 4],
        [1, 2, 3, 4],
        [2, 1, 1, 3],
        [4, 4, 4, 4],
      ],
    });
  });

  // Same actor guest-starring both as a cross-turn warmth upgrade (attempt
  // 2 shares an actor auto-revealed back in attempt 1) and a same-turn
  // coincidence (attempt 3 shares the exact actor its own auto-reveal just
  // exposed) -- both must resolve to ONE slot, not two, so the completion
  // row reflects the true distinct-actor count (4), not an inflated one.
  test("decodes a progression (p1) win with cross-turn and same-turn warmth collisions", () => {
    expect(decodeShareCode("mv-77-p1-1-6-4-100010110101")).toEqual({
      gameType: "mv",
      gameNum: "77",
      format: "progression",
      won: true,
      maxAttempts: 6,
      totalAttemptsUsed: 4,
      rows: [
        [AUTO],
        [AUTO, AUTO],
        [A, AUTO, AUTO],
        [A, AUTO, AUTO, A],
        [G, G, G, G], // completion row: 4 distinct actors, not 6
      ],
    });
  });

  test("decodes a progression (p1) full loss with no completion row", () => {
    const result = decodeShareCode("mv-42-p1-0-6-6-100010001000100010001000");
    expect(result.won).toBe(false);
    expect(result.rows).toHaveLength(7); // row 0 + 6 attempt rows, no completion row
    expect(result.rows[6]).toEqual([AUTO, AUTO, AUTO, AUTO, AUTO, AUTO, AUTO]);
  });

  test("decodes a progression (p1) instant win on guess 1", () => {
    expect(decodeShareCode("mv-42-p1-1-6-1-")).toEqual({
      gameType: "mv",
      gameNum: "42",
      format: "progression",
      won: true,
      maxAttempts: 6,
      totalAttemptsUsed: 1,
      rows: [[AUTO], [G]],
    });
  });

  test("decodes a progression (p1) gold (2+ shared actors) row", () => {
    expect(decodeShareCode("tv-42-p1-1-6-2-1202")).toEqual({
      gameType: "tv",
      gameNum: "42",
      format: "progression",
      won: true,
      maxAttempts: 6,
      totalAttemptsUsed: 2,
      rows: [
        [AUTO],
        [AUTO, GOLD, GOLD, AUTO],
        [G, G, G, G],
      ],
    });
  });

  test("degrades gracefully (does not throw) for malformed progression input", () => {
    expect(() => decodeShareCode("mv-1-p1-garbage")).not.toThrow();
    const result = decodeShareCode("mv-1-p1-garbage");
    expect(result).toEqual({
      gameType: "mv",
      gameNum: "1",
      format: "progression",
      won: false,
      maxAttempts: 6,
      totalAttemptsUsed: 0,
      rows: [[AUTO]],
    });
  });

  test("returns null instead of throwing for input that isn't a string", () => {
    expect(decodeShareCode(null)).toBeNull();
    expect(decodeShareCode(undefined)).toBeNull();
  });

  test("degrades gracefully (does not throw) for a malformed but string code", () => {
    expect(() => decodeShareCode("garbage")).not.toThrow();
  });
});
