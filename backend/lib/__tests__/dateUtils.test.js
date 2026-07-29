const { isWithinFreeWindow, zonedTodayYYYYMMDD, addZonedDays } = require("../dateUtils");

function daysAgoStr(days) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

describe("isWithinFreeWindow", () => {
  // The cutoff is calendar-day based (truncated to midnight UTC before
  // stepping back `days` days), so the boundary itself is deterministic
  // regardless of what time of day the test runs: with days=2, today,
  // yesterday, AND the day before are all within the window (3 playable
  // days total, matching "last 2 days of archive" being free everywhere
  // this is described) — only 3+ days back is locked.
  test("today's puzzle is within the free window", () => {
    expect(isWithinFreeWindow(daysAgoStr(0), 2)).toBe(true);
  });

  test("a puzzle dated one day back is within it", () => {
    expect(isWithinFreeWindow(daysAgoStr(1), 2)).toBe(true);
  });

  test("a puzzle dated exactly at the boundary (two days back) is within it", () => {
    expect(isWithinFreeWindow(daysAgoStr(2), 2)).toBe(true);
  });

  test("a puzzle dated one full day past the boundary is not within it", () => {
    expect(isWithinFreeWindow(daysAgoStr(3), 2)).toBe(false);
  });

  test("a puzzle far older than the free window is not within it", () => {
    expect(isWithinFreeWindow(daysAgoStr(30), 2)).toBe(false);
  });

  test("defaults to a 2-day window when not specified", () => {
    expect(isWithinFreeWindow(daysAgoStr(1))).toBe(true);
    expect(isWithinFreeWindow(daysAgoStr(10))).toBe(false);
  });
});

describe("zonedTodayYYYYMMDD", () => {
  test("returns a YYYY-MM-DD string for a valid timezone", () => {
    const result = zonedTodayYYYYMMDD("America/Los_Angeles");
    expect(result).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  test("falls back to a valid date string for an invalid timezone rather than throwing", () => {
    const result = zonedTodayYYYYMMDD("Not/A_Real_Zone");
    expect(result).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe("addZonedDays", () => {
  test("adds a positive delta", () => {
    expect(addZonedDays("2026-07-11", "UTC", 1)).toBe("2026-07-12");
  });

  test("subtracts with a negative delta", () => {
    expect(addZonedDays("2026-07-11", "UTC", -1)).toBe("2026-07-10");
  });

  test("correctly rolls over a month boundary", () => {
    expect(addZonedDays("2026-07-31", "UTC", 1)).toBe("2026-08-01");
  });

  test("correctly rolls over a year boundary", () => {
    expect(addZonedDays("2026-12-31", "UTC", 1)).toBe("2027-01-01");
  });
});
