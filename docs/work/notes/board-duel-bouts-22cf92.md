# Design board: the duel's bouts (2026-11-29)

One design session with the owner, on the private canvas page `r11`, in two rounds. The rulings
are in the private decisions file ("Screen anatomy" → "The duel's bouts"), never here.

## What was settled

- Round 1 played a real duel to four bouts (a tie, an open call, a tie on the last bout) and found
  every played die drawn twice (12 tiles for 8 dice), status tags going stale beside a moved die,
  nothing on the screen explaining a bout, and no trace of the bouts once they end. It proposed a
  "by status" layout; the owner preferred a design of their own.
- Round 2 drew the owner's design: two columns under a VS, Played above Remaining with one row
  per bout, dice coloured by state, no won pile or tray, the score in words under each name, the
  call as one sentence above the button. The owner accepted it with the details filled in and
  rewrote the "How a bout works" copy themselves.
- Two starting rulings from earlier the same day (owner-coloured won dice; a solid tied die in the
  tray) are superseded: the pile and the tray are gone.
- A general rule came out of it: each piece is drawn once; anywhere else it's named in words.

## What's next

- **`next/redesign-duel-bouts`:** the build. Client-only; independent of the plan-preparation
  build.

## For the next session

- Answered and removed: `questions/duel-bouts-layout`. No new questions.
- The boards' mock duel is in `design/rounds/r11.py` in the private folder (`vs_board`, `cell`,
  `dblock`), with the live game's real stakes and dice.
- `DuelBout` already carries the declarer, the call, both dice and the winner, so the arrows,
  the words and the counts need no server change.
