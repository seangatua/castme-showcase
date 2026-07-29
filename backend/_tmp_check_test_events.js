require("dotenv").config();
const supabase = require("./lib/supabaseClient");
(async () => {
  const { data } = await supabase
    .from("events")
    .select("id, event_type, game_number, created_at")
    .eq("anon_id", "00000000-0000-4000-8000-000000000001")
    .order("created_at");
  console.log(JSON.stringify(data, null, 2));
  process.exit(0);
})();
