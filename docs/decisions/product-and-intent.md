# Product and intent

- **The game is *Uneasy Lies the Head*, played asynchronously by small groups of friends.** The app should feel live where it can, but it's built for people who return hours later. [PLANNING]
- **Built for a few concurrent games and about 100 accounts a year,** run by hand. Moderation is deleting a game or an account. Public discovery, native apps and payments aren't goals. [PUBLIC_LAUNCH, PLANNING]
- **The owner's main learning goal is full-stack Go; the frontend is secondary.** Where the educational way conflicts with the fast way, the educational way wins, so the backend is deliberately hand-built. Go + Svelte beat full-stack TypeScript (too much new at once) and HTMX (hides the JSON boundary the project exists to teach). [ADR-001, PLANNING]
- **Mobile-first from day one.** Narrow layout first, 44px touch targets. [PLANNING] A "?" that opens Help may have a shorter box where it sits between two controls (2026-12-11, "Concepts where they're met"). So may the "Laws, rumors and tones" link, its box hanging below its text (2026-12-12, Screen anatomy, "Laws, rumors and tones while writing").
- **Code is MIT; the game content isn't.** Its use rests on the original author's permission for this digital version, which the README states. [PUBLIC_LAUNCH]
- **Watchers should follow the substance of a plan,** not a bare "X is resolving" line. That's the goal behind ADR-006's read-only tiers. [ADR-006]
- **Playtester findings that changed direction:**
  - Nobody knew what to do after joining a table, because the answer was "nothing yet" and nothing said so. [LOBBY]
  - One player didn't know the game had chat. [CHAT_VISUAL_HIERARCHY S5]
  - Three panels marked "12 open" read as "one from each", the opposite of the rule. [PROLOGUE_UX_ROUND2]
  - 36 boxes at once was intimidating, and waiting players couldn't touch any of them. [PROLOGUE_CHOOSING]
