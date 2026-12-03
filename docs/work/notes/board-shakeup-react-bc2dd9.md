# Design board r21: how other players react to a Shake-Up spend

Branch `claude/board-shakeup-react-bc2dd9`. A design session: no product code. Canvas page `r21`
(private), rows 0–15. The rulings went to the private rulings file ("Shake-Up"), an ADR-008
amendment, the private decisions file ("Reacting to a Shake-Up spend"), and an amendment to design
principle 5 (hidden from players: Secret text, and a choice that hasn't taken effect yet).

## What the owner ruled

- **Sealed rounds** replace the one-token reaction. Everyone picks once per round, picks are
  revealed together, and another round opens only if tokens were spent on both sides.
- **Counteracts only at the ends.** − past 0 extra becomes a counteract against raises, and + past
  CAN'T AFFORD (the spender's pool + 1) becomes a counteract against lowers. An unneeded one costs
  nothing.
- **Resolving a round** is order-free: add up raises and lowers, then counteracts answer what's
  left (never each other), then stop at 0 and CAN'T AFFORD.
- **Who pays:** only the tokens that took effect are spent, split evenly across a side. Any
  remainder goes to whoever committed most, then has the most pips, then ranks highest in the act.
- **The screens:** see `next/shakeup-react-screen.md`.
- **After picking** (caught in the coordinator's review): a reactor keeps their own live screen,
  with the Prologue's green "Ready ✓ (tap to undo)", until the round resolves.

## Items

- Added `next/shakeup-sealed-rounds.md` (server) and `next/shakeup-react-screen.md` (screens).
  They merge together.
- The owner answered the two edge cases found while writing the server item (lowers past 0, and
  a counteract meeting a counteract), so no question file is added.
- Added `questions/ready-button-one-look.md`: should the dice roll's grey "Unready" match the
  green button chosen here?
- No tracker question was answered by this board, so none is deleted. The brief came from the
  coordinator, not from a question file.

## Noticed, not fixed

- The private design canvas is at 509 of its 512-file limit. Round 4's boards were taken off it to
  fit round 5, and `design/rounds/r21d.py` redraws them. The next board needs a second canvas or a
  pruning rule.
