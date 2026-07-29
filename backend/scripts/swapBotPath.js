require("dotenv").config();
const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const headers = {
  apikey: key,
  Authorization: `Bearer ${key}`,
  "Content-Type": "application/json",
  Prefer: "return=representation",
};

const GAME_A = 215;
const GAME_B = 216;

async function main() {
  const rows = await fetch(
    `${url}/rest/v1/puzzles?select=game_number,bot_path&game_number=in.(${GAME_A},${GAME_B})`,
    { headers }
  ).then((r) => r.json());

  const a = rows.find((r) => r.game_number === GAME_A);
  const b = rows.find((r) => r.game_number === GAME_B);
  if (!a || !b) throw new Error("missing rows");

  console.log(`Before: ${GAME_A} -> ${a.bot_path.title} | ${GAME_B} -> ${b.bot_path.title}`);

  const newA = { ...b.bot_path, gameNumber: GAME_A };
  const newB = { ...a.bot_path, gameNumber: GAME_B };

  await fetch(`${url}/rest/v1/puzzles?game_number=eq.${GAME_A}`, {
    method: "PATCH",
    headers,
    body: JSON.stringify({ bot_path: newA }),
  });
  await fetch(`${url}/rest/v1/puzzles?game_number=eq.${GAME_B}`, {
    method: "PATCH",
    headers,
    body: JSON.stringify({ bot_path: newB }),
  });

  const verify = await fetch(
    `${url}/rest/v1/puzzles?select=game_number,puzzle_date,bot_path->>title,movies(title)&game_number=in.(${GAME_A},${GAME_B})`,
    { headers }
  ).then((r) => r.json());
  console.log("After:", JSON.stringify(verify, null, 2));
}

main().catch((e) => console.error("ERR", e.message));
