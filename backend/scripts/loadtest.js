// backend/scripts/loadtest.js — manual, on-demand load-test pass. Not run
// in CI, not run automatically against anything live. Run this yourself
// against localhost (with your real .env) or a staging deploy before
// flipping on any traffic-driving feature (e.g. AdSense).
//
// Usage:
//   node scripts/loadtest.js [--url http://localhost:3001]
const autocannon = require("autocannon");

function getUrl() {
  const flagIndex = process.argv.indexOf("--url");
  if (flagIndex !== -1 && process.argv[flagIndex + 1]) {
    return process.argv[flagIndex + 1];
  }
  return "http://localhost:3001";
}

async function runOne(label, url) {
  console.log(`\n--- ${label} (${url}) ---`);
  const result = await autocannon({
    url,
    connections: 20,
    duration: 10,
  });
  console.log(autocannon.printResult(result));
  return result;
}

async function main() {
  const baseUrl = getUrl();
  await runOne("GET /api/puzzle?day=today", `${baseUrl}/api/puzzle?day=today`);
  await runOne("GET /api/archive", `${baseUrl}/api/archive`);
}

main().catch((err) => {
  console.error("[loadtest] failed:", err);
  process.exit(1);
});
