# Design board: out-of-turn actions (2026-11-30)

One design session with the owner, on the private canvas page `r13`, in two rounds. The rulings
are in the private decisions file ("Screen anatomy" → "Out-of-turn actions") and rulings file
(Make War; Assets and main characters), never here.

## What was settled

- The two actions the app let players take "at any time" were joining a war under way and
  changing main character. The book ties both to moments (sides settled before the cost of battle
  is paid; a swap shown in a scene), and the app's any-time versions let a break land inside a
  resolving plan, a duel's take most of all, which is why `settleDuelClaimsAfterDestroy` exists.
- **War:** an outsider joins only in the cost of battle at the start of a row, an open peace
  proposal included, and joins and pays in one action; the "joining, entry to pay" stage goes.
- **Main character:** a swap only while a turn's scene is set or played, or in the plan step
  after it, for any player. The owner proposed a blocklist; worked state by state, it opened the
  same moments, and the build is an allowlist of row states so new states start closed. "Plan
  preparation" means the Prepare a plan page only, not the rows a plan waits.
- The star states the rule when the window is shut (the owner's wording); the picker warns when a
  tear destroys the old main character; no way in from the scene step.
- The API's three unused asset routes go, and the swap route refuses a demote (a loophole that
  skipped the tear).

## What's next

- **`next/war-join-in-cost-step`** and **`next/main-character-swap-window`:** independent of each
  other; they can run in parallel.
- **`next/unused-asset-routes`:** any time.
- **`next/duel-destroy-cleanup`:** only after both gate builds have merged.

## For the next session

- Answered: the join-during-a-proposal point in `questions/make-war-peace-proposal-loose-ends`
  (edited, not deleted: its other points stay open). New: `questions/war-many-sides-and-alliances`.
- `R13-11`'s payment tiles are a stand-in drawing: the build uses `BattleCostForm`.
- The boards are in `design/rounds/r13.py` in the private folder. The dev games used for the
  screenshots have been cleaned up.
