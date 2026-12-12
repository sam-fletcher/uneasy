---
title: "Motion: the chip clock slides inside its chip, your own bounces, and the who-line and title turn over"
order: 71
---

The Motion board (2026-12-11; private design canvas, page `p3`, artboards `MO3-00`, `MO3-10`, `MO3-20`; the
options that lost are on pages `p1` and `p2`; the title bar and the cross-panel case were ruled at the review of
#442) ruled how the two pieces at the top of the table page move when the
game changes whom it waits on. Today both snap in one frame, and a clock arriving adds 20px to its chip, so the
chips beside it jump. Recommended model: Sonnet (first-render suppression and the reduced-motion split are easy
to get subtly wrong).

**The clock on a player chip** (`table/PlayerRow.svelte`, today `{#if waiting}<ClockMark …/>`):

- **Arriving:** the chip opens first (150 ms, ease-in-out), then the clock slides in from the left edge of its
  own window at the chip's right end (the 4px gap, the clock, the padding) and settles (200 ms, ease-out).
- **Leaving:** the clock slides out to the right through the chip's rounded end (150 ms, ease-in), then the chip
  closes (150 ms).
- The clock is never seen outside its chip and never crosses the name. Neighbouring chips never jump: they move
  only as the widths ease. Since #441 the row is centred, so one chip opening moves every chip a little; the
  easing covers that too.
- One way to get the width to ease: put the clock in a wrapper whose width (or `inline-size`) eases between 0 and
  20px with `overflow: hidden`, so the chip grows with it, and slide the clock inside that wrapper. A chip's width
  is `auto`, which CSS can't transition directly.
- **On your own chip only**, once the clock has slid in, it bounces three times, each lower: up 6px, 3px, then
  1px, about 530 ms in all. Other players' clocks only slide.

**The who-line** (`shared/StepHeading.svelte`):

- It turns over like a ledger line. The old line lifts 8px and fades (160 ms, ease-in). The new line rises from
  8px below into its place (220 ms, ease-out), starting 100 ms in. It always moves upward. Two layers stacked in
  one grid cell let them cross without the heading changing height.
- Only the part that changed moves. A step label whose words change turns with the who-line, or on its own if
  the who-line stays the same. A label whose words stay the same doesn't move or change colour.
- **When it starts:** 300 ms after a clock moves, so the mark says who first and the words follow. If no clock
  moves (only the label changed, or the step waits on nobody's chip, like the lobby's "1 more player to join"),
  it starts at once.
- **It turns only inside a heading that stays mounted.** `<StepHeading>` is drawn inside whichever panel holds the
  open step (`PlanPanel`'s preparation step, `DiceRollPanel`, `ResolvingCard`, `MainEventView` for scene setup
  and the rest, and the page itself above the Prologue and the Shake-Up). When a hand-off moves the step to
  another panel, the old heading unmounts with its panel, so a newly mounted heading **arrives still**, with the
  rest of its panel. These keep their instance and so turn: Prologue claims and rounds (the page's
  `phaseHeading`), the roll's "Aid or interfere" to "The roll", and the steps inside one plan's card. These swap
  instances and arrive still: preparing to scene setup, a plan's step to its roll opening and back, and a new
  row. "While you wait" headings never turn, because their words don't change.

**The title bar** (`table/TableTitleBar.svelte`, its words from `tableTitle()`: "Prologue · Round 2", "Row 6 ·
Scene", "Row 6 · Seek Answers"): when its words change, it turns over exactly as the who-line does, at the same
moment (300 ms after a clock moves, or at once if none moves). It never unmounts, and its words change at the
moments a step jumps to a new panel, so across panels it carries the turn the who-line can't. The ruling was the
owner's idea, at the review of #442.

**When nothing moves:** motion is only for a change made while the player is watching.
- **Arrive still:** the first load; a reconnect; the tab becoming visible again. The page fills in after it
  loads, so a plain `{#if}` transition would play on every load.
- **Watched, so these move:** every change a WebSocket event brings while the tab is open and visible, including a
  **phase change**, such as the Prologue's last claim handing over to the main event. A player sees that happen.
- `loadGameState` (`routes/table/[id]/+page.svelte`, the comment near "Every loadGameState after the first") runs
  for all of these: a reconnect, a tab made visible again, a phase change, and the closing's resync after a
  refused action. So the gate has to know why it ran. Something like "should this reload animate" from the caller
  would do. "Skip the first one after a resync" would freeze the phase change. What already exists:
  `tableSettled`, passed down as `settled={tableSettled}`, goes true after the first load; and `wasLoaded` tells
  the first load from the rest. The closing's resync after a refused action re-reads state the player was already
  shown, so treat it as still (my reading; it changes nothing the board drew).

**Reduced motion:** fades only, 120 ms, linear.
- The clock fades where it stands.
- A chip takes its new width in one step: before its clock fades in, after its clock has faded out.
- The who-line and the title crossfade in place.
- No slide, no bounce, no turn.

Put each CSS guard in the same file as its keyframes. JS-driven transitions ask `lib/reducedMotion.ts`.

**Also:**
- Update `docs/STYLE_GUIDE.md` "Motion & the deck" with the house rules this introduces: motion only for a change
  made while watching; each part at its own pace (a mark 150–200 ms, a line 200–250 ms, a flourish up to about
  half a second; ease-out arriving, ease-in leaving); cause before effect; a flourish only for the viewer;
  nothing jumps or crosses; reduced motion keeps the feedback as 120 ms fades.
- Keep the `aria-label` wording as it is. A screen reader gets no motion.

Verify at 375px with three players, each in their own browser context:
- One player finishes so the move passes; the chips and who-line move as described on every screen.
- A Prologue round where all three are owed and finish one by one; the next round brings the clocks back and the
  title turns to the next round.
- A hand-off that changes panel (preparing to scene setup, or a step to its roll): the title turns, and the new
  heading arrives still.
- A reload, a reconnect (drop the socket) and the tab hidden then shown again: all still.
- Reduced motion on (Playwright `reducedMotion: 'reduce'`).

A short screen recording, or frames at 0, 150, 350 and 700 ms after a change, is better evidence than a single
screenshot.
