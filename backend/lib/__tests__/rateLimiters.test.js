const express = require("express");
const request = require("supertest");
const { makeLimiter } = require("../rateLimiters");

describe("rate limiter enforcement", () => {
  test("blocks the request after max is exceeded within the window", async () => {
    // makeLimiter's skip reads process.env.NODE_ENV at request time, so it
    // must be flipped off of "test" for this one assertion to exercise the
    // real (production) enforcement path rather than the test bypass.
    const originalEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      const app = express();
      const limiter = makeLimiter({ windowMs: 60_000, max: 2 });
      app.use(limiter);
      app.get("/x", (req, res) => res.json({ ok: true }));

      const agent = request(app);
      await agent.get("/x").expect(200);
      await agent.get("/x").expect(200);
      const res = await agent.get("/x");
      expect(res.status).toBe(429);
    } finally {
      process.env.NODE_ENV = originalEnv;
    }
  });

  test("named limiters are skipped under NODE_ENV=test", async () => {
    const { searchLimiter } = require("../rateLimiters");
    const app = express();
    app.use(searchLimiter);
    app.get("/x", (req, res) => res.json({ ok: true }));

    const agent = request(app);
    for (let i = 0; i < 5; i++) {
      await agent.get("/x").expect(200);
    }
  });
});
