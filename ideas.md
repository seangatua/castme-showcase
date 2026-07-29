Daily, 6-attempt movie puzzle

You reveal cast members one by one

Skips allowed (reveal next actor)

Streaks, share grid, countdown

Attempt hover/tap history bubbles

TMDB-powered data

Now fully deployed: backend on Render, frontend on Vercel, domain castme.wtf

So I can absolutely rebuild / continue whatever we planned in that other chat as long as you tell me what you want to pick back up:

Launch stuff (SEO, OpenGraph, Reddit post templates, “What is this?” page, etc.)

More mechanics (hard mode, archives, streak protection, stats page)

Monetization (AdSense placement, simple analytics metrics)

UX polish (copy, copy-to-clipboard text, mobile tweaks)

///////
share button needs to -> guess this movie # attempts can you beat me on castme.wtf
posters of actors link to actor pages (at games end)
when you click on career stats -> need to make an account to see all stats -> cookies maybe ?
        They should still get:

        Today’s stats (in that card you already have)
        Local streak (stored in localStorage)
        Basic career stats preview:
        Games played
        Current streak
        Best streak

        But:
        You cap them, e.g. “Last 10 games”
        You store it locally, so if they switch devices, it doesn’t follow them
        You show a little banner like:
        “Want your stats saved across devices?
        Create a free account.”
        When they click “Career Stats”:
        They see a partial stats view (local-only)

        Below that:
        A clear CTA: “Create an account to sync & see full history”
        🔹 For signed-in users
        They get:
        Full lifetime stats (from Supabase)
        Streaks, average guesses, win rate, losses, all-time graphs if you want

        Maybe “since: [date you joined]” so it feels like a real profile


        **HOW IT WOULD BE IMPLEMENTED**

        After a win / loss, on the “Today’s Stats” modal

        At the bottom:

        “Don’t lose this streak. Save your stats with an account.”
        [Create Account]

        On Career Stats modal

        If not signed in:
        Show a cropped view (e.g., only current streak + games played)
        And a locked section:

        “Full stats (lifetime, distribution, history) require an account.”
        [Sign up to unlock]

        Maybe subtle banner on home

        Tiny line under title:
        “Signed in players keep streaks synced across devices. [Sign in]”
        V1 local-only stats (no auth, no locked sections):

        Career Stats modal with all local metrics.

        This gets the UX right and makes people love checking stats.

        Add tiny hints about future accounts (just copy).

        Once DAU is non-trivial and the core loop is stable:

        Hook up Supabase Auth.

        Track stats in Supabase for signed-in users.

        Introduce V2 unsigned version with the locked “Lifetime stats & sync across devices” card.

        Finally, switch signed-in users to V2 signed-in view.
-------------------------------------------------------------------------------------------------------

OPTIONAL HARD MODE -> 3 TILES INSTEAD OF 6
OPTIONAL ARCHIVE MAP -> PLAY PREVIOUS PUZZLES
////////
set up OpenGraph preview image [similar to the card that opens for spotify and other apps]
add SEO metadata[mention godaddy]
add analytics [vercer, firebase adajacent]
add TMDB attribution footer
add “How To Play” page
write the Reddit launch post
write a pinned Tweet
give you a 3-day launch plan
help you load your first 100 movies
build a puzzle editor screen
or tune your streak screen / animations