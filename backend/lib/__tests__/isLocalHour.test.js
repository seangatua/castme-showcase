const { isLocalHour } = require("../isLocalHour");

function currentUtcHour() {
  return Number(
    new Intl.DateTimeFormat("en-US", { timeZone: "UTC", hour: "numeric", hour12: false }).format(new Date())
  );
}

describe("isLocalHour", () => {
  test("returns true when the given timezone's current hour matches the target", () => {
    const hour = currentUtcHour();
    expect(isLocalHour("UTC", hour)).toBe(true);
  });

  test("returns false when it doesn't match", () => {
    const hour = currentUtcHour();
    const wrongHour = (hour + 12) % 24;
    expect(isLocalHour("UTC", wrongHour)).toBe(false);
  });

  test("defaults to UTC when no timezone is given", () => {
    const hour = currentUtcHour();
    expect(isLocalHour(null, hour)).toBe(true);
  });

  test("returns false instead of throwing for an invalid timezone", () => {
    expect(isLocalHour("Not/A_Real_Zone", 9)).toBe(false);
  });
});
