# Design board: several players acting (2026-11-30)

One design session with the owner, on the private canvas page `r12`, in four rounds. The rulings
are in the private decisions file ("Screen anatomy" → "Several players acting"), the private rulings
file ("Plans in general" and five plans' sections) and a note on ADR-006, never here.

## What was settled

- Row 0 of the board lists every place the game waits on several players at once, in three kinds:
  one shared step where each adds a piece, the same private choice made by each, and different
  steps owed at once. The owner asked whether the third kind should be designed out. It was: **the
  game waits on one step at a time.** Five places ran two steps in parallel (Decree's statement and
  joiners, Seek Answers' question, the Festivity's insisted mar, counter-propaganda, two wars'
  costs). Each is sequenced, with the book's order or a rule dependency behind it. The re-aim was
  already a pause.
- The owner then asked why watchers in plan resolution looked different from the rest of the app.
  The cause was plumbing, not design: live drafts were dropped for resolution on 2026-10-31 for
  cost, so its copies of the actor's picker were always empty, and each plan covered the gap its own
  way. Ruled: **one rule app-wide, a 1:1 copy grey for gold**, which during resolution shows the
  actor's options and committed picks. A copy that is only a list of assets goes; a step several
  players owe is drawn once.
- Your own part of a step has three states (to do, done but changeable, done), and the who-line
  keeps naming up to two players.
- Rejected along the way: a section per player for a watcher of different steps (moot once they
  were sequenced), and "the step plus your own part, never another player's controls", which
  contradicted preparation's copy.

## What's next

- **`next/one-step-at-a-time`** first: the server sequencing, five small pieces in different
  handler files.
- **`next/watcher-copies-show-options`** after it (it shares Decree's panel): the frontend.
- New question: `questions/saved-live-drafts`. Answered and deleted: `questions/several-players-acting`.

## For the next session

- Row 2 (Q3) of the board is marked superseded; rows 1 and 4 are what to build from.
- The boards are in `design/rounds/r12.py` in the private folder.
