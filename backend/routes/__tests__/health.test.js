const express = require("express");
const request = require("supertest");
const healthRouter = require("../health");

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use(healthRouter);
  return app;
}

describe("GET /api/health", () => {
  test("returns ok:true", async () => {
    const res = await request(buildApp()).get("/api/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
  });
});

describe("GET /api/time", () => {
  test("resolves a valid tz", async () => {
    const res = await request(buildApp()).get("/api/time?tz=America/New_York");
    expect(res.status).toBe(200);
    expect(res.body.resolvedTz).toBe("America/New_York");
    expect(res.body.nowInTz).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/);
  });

  test("falls back to UTC for an invalid tz", async () => {
    const res = await request(buildApp()).get("/api/time?tz=Not/A_Zone");
    expect(res.status).toBe(200);
    expect(res.body.resolvedTz).toBe("UTC");
  });

  test("defaults to UTC when no tz is given at all", async () => {
    const res = await request(buildApp()).get("/api/time");
    expect(res.status).toBe(200);
    expect(res.body.resolvedTz).toBe("UTC");
  });
});
