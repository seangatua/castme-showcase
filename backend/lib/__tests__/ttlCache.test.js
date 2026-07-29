const { makeCache, makeKeyedCache } = require("../ttlCache");

// These tests exercise the real (non-test-mode) caching path, so NODE_ENV
// must be flipped off "test" for the duration — same technique used in
// rateLimiters.test.js for its enforcement assertion.
function withRealCaching(fn) {
  return async () => {
    const originalEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      await fn();
    } finally {
      process.env.NODE_ENV = originalEnv;
    }
  };
}

describe("makeCache", () => {
  test(
    "serves from cache within the TTL instead of refetching",
    withRealCaching(async () => {
      const fetch = jest.fn().mockResolvedValue("value-1");
      const cache = makeCache({ ttlMs: 60_000, fetch });

      expect(await cache.get()).toBe("value-1");
      expect(await cache.get()).toBe("value-1");
      expect(fetch).toHaveBeenCalledTimes(1);
    })
  );

  test(
    "refetches after the TTL expires (stale-while-revalidate: the expiring call still returns the old value)",
    withRealCaching(async () => {
      const fetch = jest.fn().mockResolvedValueOnce("value-1").mockResolvedValue("value-2");
      const cache = makeCache({ ttlMs: 10, fetch });

      expect(await cache.get()).toBe("value-1"); // primes the cache
      await new Promise((resolve) => setTimeout(resolve, 20)); // let the TTL lapse

      // Entry is now stale: this call kicks off a background refresh but
      // still returns the last-known value immediately (non-blocking).
      expect(await cache.get()).toBe("value-1");
      await new Promise((resolve) => setImmediate(resolve)); // let the background refresh land
      expect(await cache.get()).toBe("value-2");
      expect(fetch).toHaveBeenCalledTimes(2);
    })
  );

  test(
    "caches a falsy fetched value (null) rather than refetching every time",
    withRealCaching(async () => {
      const fetch = jest.fn().mockResolvedValue(null);
      const cache = makeCache({ ttlMs: 60_000, fetch });

      expect(await cache.get()).toBeNull();
      expect(await cache.get()).toBeNull();
      expect(fetch).toHaveBeenCalledTimes(1);
    })
  );

  test(
    "does not cache a rejected fetch",
    withRealCaching(async () => {
      const fetch = jest.fn().mockRejectedValueOnce(new Error("db down")).mockResolvedValueOnce("recovered");
      const cache = makeCache({ ttlMs: 60_000, fetch });

      await expect(cache.get()).rejects.toThrow("db down");
      expect(await cache.get()).toBe("recovered");
      expect(fetch).toHaveBeenCalledTimes(2);
    })
  );

  test("bypasses caching entirely under NODE_ENV=test", async () => {
    const fetch = jest.fn().mockResolvedValue("value");
    const cache = makeCache({ ttlMs: 60_000, fetch });

    await cache.get();
    await cache.get();
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

describe("makeKeyedCache", () => {
  test(
    "isolates cached entries per key",
    withRealCaching(async () => {
      const fetch = jest.fn((key) => Promise.resolve(`value-for-${key}`));
      const cache = makeKeyedCache({ ttlMs: 60_000, fetch });

      expect(await cache.get("a")).toBe("value-for-a");
      expect(await cache.get("b")).toBe("value-for-b");
      expect(await cache.get("a")).toBe("value-for-a");
      expect(fetch).toHaveBeenCalledTimes(2);
    })
  );

  test(
    "caches a falsy fetched value (null) per key",
    withRealCaching(async () => {
      const fetch = jest.fn().mockResolvedValue(null);
      const cache = makeKeyedCache({ ttlMs: 60_000, fetch });

      expect(await cache.get("2026-07-12")).toBeNull();
      expect(await cache.get("2026-07-12")).toBeNull();
      expect(fetch).toHaveBeenCalledTimes(1);
    })
  );
});
