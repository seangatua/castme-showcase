- -----------------------------------------------
**FOR REPUZZLING THE DATABASE WITH NEW ORDER**

1. ~~~TRUNCATE TABLE puzzles RESTART IDENTITY CASCADE;~~~
2. ~~~cd /Users/seangatua/casted/backend~~~
    ~~~&& node scripts/seedPuzzles.js~~~

- -----------------------------------------------
**FULL STRESS ANALYTICS**

🔥 Daily performance
→ Logs → Performance / Postgres Queries
🧠 Where bottlenecks form
→ Database → Query Performance
🧮 Macro resource levels
→ Settings → Usage & Billing → Database Usage
🌐 Backend load patterns
→ Logs → API
