process.env.RESTORE_TOKEN_SECRET = "test-restore-secret";
const { signRestoreToken, verifyRestoreToken } = require("../restoreToken");

describe("signRestoreToken / verifyRestoreToken", () => {
  test("a freshly signed token verifies and returns the original email", () => {
    const token = signRestoreToken("player@example.com");
    const payload = verifyRestoreToken(token);
    expect(payload.email).toBe("player@example.com");
  });

  test("a tampered token is rejected", () => {
    const token = signRestoreToken("player@example.com");
    expect(() => verifyRestoreToken(token + "x")).toThrow();
  });

  test("a malformed token (missing signature) is rejected", () => {
    expect(() => verifyRestoreToken("not-a-real-token")).toThrow("Malformed token");
  });

  test("an empty/undefined token is rejected", () => {
    expect(() => verifyRestoreToken(undefined)).toThrow();
  });

  test("a token signed under a different secret is rejected", () => {
    const token = signRestoreToken("player@example.com");
    const originalSecret = process.env.RESTORE_TOKEN_SECRET;
    process.env.RESTORE_TOKEN_SECRET = "a-different-secret";
    expect(() => verifyRestoreToken(token)).toThrow("Bad signature");
    process.env.RESTORE_TOKEN_SECRET = originalSecret;
  });
});
