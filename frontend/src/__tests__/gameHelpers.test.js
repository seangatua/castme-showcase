import { describe, test, expect } from "vitest";
import { seededShuffle, cleanCharacter } from "../gameHelpers";

describe("seededShuffle", () => {
  test("is deterministic for the same seed", () => {
    const arr = [1, 2, 3, 4, 5];
    expect(seededShuffle(arr, 42)).toEqual(seededShuffle(arr, 42));
  });

  test("produces a different order for a different seed (statistically, for this array)", () => {
    const arr = [1, 2, 3, 4, 5, 6, 7, 8];
    expect(seededShuffle(arr, 1)).not.toEqual(seededShuffle(arr, 2));
  });

  test("does not mutate the input array", () => {
    const arr = [1, 2, 3];
    seededShuffle(arr, 7);
    expect(arr).toEqual([1, 2, 3]);
  });

  test("returns an array with the same elements, just reordered", () => {
    const arr = ["a", "b", "c", "d"];
    const result = seededShuffle(arr, 99);
    expect(result.sort()).toEqual([...arr].sort());
  });
});

describe("cleanCharacter", () => {
  test("strips voice/uncredited/cameo annotations", () => {
    expect(cleanCharacter("Woody (voice)")).toBe("Woody");
    expect(cleanCharacter("Some Guy (uncredited)")).toBe("Some Guy");
    expect(cleanCharacter("Cameo Guy (cameo appearance)")).toBe("Cameo Guy");
  });

  test("drops numbered generic roles like 'Thug #2'", () => {
    expect(cleanCharacter("Thug #2")).toBeNull();
  });

  test("drops bare generic roles case-insensitively", () => {
    expect(cleanCharacter("Narrator")).toBeNull();
    expect(cleanCharacter("NURSE")).toBeNull();
  });

  test("returns null for empty/whitespace-only input", () => {
    expect(cleanCharacter("   ")).toBeNull();
    expect(cleanCharacter(null)).toBeNull();
    expect(cleanCharacter(undefined)).toBeNull();
  });

  test("keeps a genuine named character unchanged", () => {
    expect(cleanCharacter("Jack Dawson")).toBe("Jack Dawson");
  });
});
