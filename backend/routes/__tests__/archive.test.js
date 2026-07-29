const { makeSupabaseMock } = require("../../test/mockSupabase");

const mockSupabaseInstance = makeSupabaseMock();
jest.mock("../../lib/supabaseClient", () => mockSupabaseInstance.client);

const express = require("express");
const request = require("supertest");
const archiveRouter = require("../archive");

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use(archiveRouter);
  return app;
}

describe("GET /api/archive", () => {
  test("maps puzzle rows into the archive list shape", async () => {
    mockSupabaseInstance.queueResult({
      data: [
        { game_number: 225, puzzle_date: "2026-07-12", movies: { title: "Spider-Man: Homecoming" } },
        { game_number: 224, puzzle_date: "2026-07-11", movies: { title: "Monster-in-Law" } },
      ],
      error: null,
    });

    const res = await request(buildApp()).get("/api/archive");
    expect(res.status).toBe(200);
    expect(res.body).toEqual([
      { gameNumber: 225, date: "2026-07-12", movie: { title: "Spider-Man: Homecoming" } },
      { gameNumber: 224, date: "2026-07-11", movie: { title: "Monster-in-Law" } },
    ]);
  });

  test("returns a clean 500 (not a crash) when Supabase errors", async () => {
    mockSupabaseInstance.queueResult({ data: null, error: { message: "db down" } });

    const res = await request(buildApp()).get("/api/archive");
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: "Failed to load archive" });
  });

  test("defaults a missing movie title to an empty string rather than crashing", async () => {
    mockSupabaseInstance.queueResult({
      data: [{ game_number: 1, puzzle_date: "2026-01-01", movies: null }],
      error: null,
    });

    const res = await request(buildApp()).get("/api/archive");
    expect(res.status).toBe(200);
    expect(res.body[0].movie.title).toBe("");
  });
});

describe("POST /api/archive/record", () => {
  test("rejects a request missing required fields", async () => {
    const res = await request(buildApp()).post("/api/archive/record").send({});
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "Missing required fields" });
  });

  test("records a game and returns 201 on success", async () => {
    // First queued result: getEntitlements' internal player_stats lookup.
    mockSupabaseInstance.queueResult({ data: { premium: true, archive_access: false, hard_mode_access: false }, error: null });
    // Second queued result: the archived_player_games insert.
    mockSupabaseInstance.queueResult({ error: null });

    const res = await request(buildApp()).post("/api/archive/record").send({
      anonId: "anon-1",
      gameNumber: 224,
      puzzleDate: "2026-07-11",
      result: "won",
      attempts: 3,
      gameType: "movie",
    });

    expect(res.status).toBe(201);
    expect(res.body).toEqual({ ok: true });
  });

  test("returns a clean 500 when the insert fails", async () => {
    mockSupabaseInstance.queueResult({ data: null, error: null }); // entitlements lookup (no row -> non-premium)
    mockSupabaseInstance.queueResult({ error: { message: "insert failed" } }); // the insert itself

    const res = await request(buildApp()).post("/api/archive/record").send({
      anonId: "anon-1",
      gameNumber: 224,
      result: "won",
    });

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: "Failed to record" });
  });
});
