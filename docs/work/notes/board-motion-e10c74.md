# Design board: motion and transitions

Branch `claude/board-motion-e10c74`. A design board with the owner, private canvas "Uneasy · Motion and
transitions", pages `p1` to `p3` (round files `design/rounds/mo1.py` to `mo3.py` in the private folder). Tracker
files only, no product code.

## What the board was about

The owner's brief: animation is spotty, and transitions need work, above all when you stop blocking the table and
when it becomes your move. Seeds: the clock on the player chips, and the who-line animating when it changes.

- **Pass 1** inventoried what moves today. Only six things move, mostly in the Prologue or a sheet. Every change
  the game itself makes snaps: the clock (which also makes its neighbours jump), the who-line, the copy switch,
  the marks, folds, chat and the roll.
  It then drew quiet, bold and playful options across the clock, the who-line, the whole hand-off, the switch to
  the muted copy after a Prologue claim (folded in from the Watching board's question once #398 landed), the
  marks, folds, chat and the roll.
- The owner found that too much to weigh at once, and narrowed it to the clock and the who-line together.
- **Pass 2** set each clock option against each who-line option.
- **Pass 3** drew the owner's own idea: a clock that slides inside its chip, with a bounce.

## Rulings (recorded in the private decisions file, "Screen anatomy" → "Motion")

- **The chip clock slides inside its chip.** The chip opens, then the clock slides in from the left; leaving, it
  slides out through the chip's right end, then the chip closes. Each part moves at its own pace, and no chip
  jumps.
- **A clock arriving on your own chip bounces three times, each lower.** Other players' clocks only slide.
- **The who-line turns over like a ledger line, 300 ms after the clock moves.** A label whose words change turns
  with it.
- **Under reduced motion, 120 ms fades only.**
- **At the coordinator's review:** a who-line that arrives with a new panel arrives still (the heading lives inside
  each panel, so there is no old line to lift), and the title bar turns over instead, with the who-line's turn
  (the owner's idea).
- **General rules for screens not yet drawn:**
  - motion only for a change made while you're watching;
  - each part moves at its own pace;
  - cause before effect;
  - a flourish only for you;
  - nothing jumps and nothing crosses;
  - reduced motion keeps the feedback and drops the movement.

## Tracker changes

- Added `next/motion-chips-who-line.md` (Sonnet).
- Kept and rewrote `questions/motion-own-claim-to-copy.md`. The coordinator expected this PR to delete it, but the
  owner set the copy switch aside, so it stays open, now pointing at pass 1's four drawn options.
- Added `questions/motion-marks-folds-chat.md` and `questions/motion-roll-reveal.md` for the other pieces set
  aside.

## Open for the owner

- The three question files above.
- Since #441 the chip row is centred, so a chip opening moves every chip a little. The build item says the easing
  covers it. It wasn't drawn on the canvas (the boards were drawn left-aligned), so check it in the build's
  evidence.
