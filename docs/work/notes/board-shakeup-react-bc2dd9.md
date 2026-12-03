# Design board r21: how other players react to a Shake-Up spend

Branch `claude/board-shakeup-react-bc2dd9`. A design session: no product code. Canvas page `r21`
(private), rows 0–15. The rulings went to the private rulings file ("Shake-Up"), an ADR-008
amendment, the private decisions file ("Reacting to a Shake-Up spend"), and an amendment to design
principle 5 (hidden from players: Secret text, and a choice that hasn't taken effect yet).

## What the owner ruled

- **Sealed rounds** replace the one-token reaction. Everyone picks once per round, picks are
  revealed together, and another round opens only if tokens were spent on both sides.
- **Counteracts only at the ends.** − past the floor becomes a counteract, and + past the ceiling
  (the spender's pool + 1) becomes a reserve. An unneeded one costs nothing.
- **Who pays:** the richest are charged first, then by rank in the act. Raises past the ceiling go
  back, and the log says so only when it happens.
- **The screens:** see `next/shakeup-react-screen.md`.

## Items

- Added `next/shakeup-sealed-rounds.md` (server) and `next/shakeup-react-screen.md` (screens).
  They merge together.
- Added `questions/shakeup-sealed-round-edges.md`, which blocks two cases of the server item.
- No tracker question was answered by this board, so none is deleted. The brief came from the
  coordinator, not from a question file.

## Noticed, not fixed

- The private design canvas is at 509 of its 512-file limit. Round 4's boards were taken off it to
  fit round 5, and `design/rounds/r21d.py` redraws them. The next board needs a second canvas or a
  pruning rule.
