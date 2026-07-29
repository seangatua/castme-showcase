const { normalizeForSearch, fuzzyFallback, fuzzyThreshold } = require("../fuzzySearch");

describe("normalizeForSearch", () => {
  test("lowercases and strips punctuation", () => {
    expect(normalizeForSearch("Monster-in-Law")).toBe("monsterinlaw");
    expect(normalizeForSearch("Don't Look Up")).toBe("dontlookup");
  });
});

describe("fuzzyThreshold", () => {
  test("is tight for short queries so a 3-char query can't match almost anything", () => {
    expect(fuzzyThreshold(3)).toBe(1);
  });
  test("loosens gradually for longer queries", () => {
    expect(fuzzyThreshold(5)).toBe(2);
    expect(fuzzyThreshold(10)).toBe(3);
  });
});

describe("fuzzyFallback", () => {
  const candidates = [
    { id: 1, title: "Monster-in-Law", year: 2005, title_normalized: "monsterinlaw" },
    { id: 2, title: "Monster's Ball", year: 2001, title_normalized: "monstersball" },
    { id: 3, title: "Don't Look Up", year: 2021, title_normalized: "dontlookup" },
  ];

  test("finds the intended title despite a substitution typo", () => {
    const results = fuzzyFallback(candidates, "mondter in law", 5);
    expect(results[0].title).toBe("Monster-in-Law");
  });

  test("finds a title missing all its punctuation", () => {
    const results = fuzzyFallback(candidates, "dont look up", 5);
    expect(results[0].title).toBe("Don't Look Up");
  });

  test("correctly handles a genuine adjacent-letter swap (transposition)", () => {
    const results = fuzzyFallback(candidates, "mnoster in law", 5);
    expect(results.map((r) => r.title)).toContain("Monster-in-Law");
  });

  test("returns nothing when nothing is close enough within the tiered threshold", () => {
    const results = fuzzyFallback(candidates, "xyzxyz", 5);
    expect(results).toHaveLength(0);
  });

  test("respects the limit parameter", () => {
    const manyCandidates = Array.from({ length: 30 }, (_, i) => ({
      id: i,
      title: `Monster Movie ${i}`,
      title_normalized: `monstermovie${i}`,
    }));
    const results = fuzzyFallback(manyCandidates, "monster movie", 5);
    expect(results.length).toBeLessThanOrEqual(5);
  });
});
