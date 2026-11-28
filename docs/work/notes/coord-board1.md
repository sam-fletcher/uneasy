# Coordinator: design board 1 (2026-11-27 to 2026-11-28)

This coordinator took over the plan in [coord-question-pass.md](coord-question-pass.md) and ran its
first design board: the screens outside a plan, with the Prologue. The rulings are in the private
decisions file ("Screen anatomy", "Screens outside a plan"), never here.

## What was done

- **The four ready builds** were all built on Haiku at high effort and merged: #142 (check-fast in a
  fresh worktree, clean), #143 (render crash reports), #144 (the Make Demands stand-in line) and #147
  (festivity duel terms). #143, #144 and #147 each went back once. #149 (Haiku) added a CI guard for
  two migrations that share a number, after #143 and #146 both picked 060.
- **Board 1 took two rounds of mockups and is signed off.** It settled ten of the questions. Nine
  question files are deleted in this branch. `player-row-details` keeps everything except the
  game-end case, which moves to the marks board.
- **Two general rules came out of it, each with a test:** one heading per screen, and a screen
  ordered by the decision it asks for. A third reserves the filled circle for status dots. All three
  apply to screens nobody has drawn yet.
- **The build is split in two,** because the end screen reuses the Prologue closing's recap:
  `redesign-prologue`, then `redesign-phase-screens` (the lobby, Shake-Up, vote and end).

## The plan from here

Unchanged from [coord-question-pass.md](coord-question-pass.md), starting at board 2 (someone else's
pick). Two leftovers from board 1:

- The owner's first answer reversed my proposed ordering rule. Players should read the rules (in
  shut disclosures) *before* deciding, not after. Proposals for later boards should start from that.
- One question settles more than its own case. The answer that put the gold choice circles beside
  the pale "new" dot surfaced a rule the code already half-stated (`--radius-dot`). Check a board's
  marks against the existing tokens before drawing a new one.
