# A chat time floats, and moves nothing

## What changed and why

Hovering (or tapping) a line in chat could rewrap it, and a pressable asset name jumped out from
under the mouse: a log line's time had its own grid column, which had no width until the time
showed. The owner ruled (2026-12-12) that every per-line time floats as a small chip raised over
the row's top-right edge, one recipe on every device.

All in `ChatPanel.svelte`:

- **`.time-chip`:** absolute, `bottom: 100%`, so it takes no room and sits wholly above its row.
  Raised fill, `--color-border` hairline, fully round, 24px high, faint 12px, no shadow (only
  sheets and the asset peek cast them).
- **Log line and ranking headline:** the chip is the time itself. `.log` is `auto 1fr`.
- **Messages:** one chip for bylines, grouped messages and Does, holding the time and the "⋯".
- **Hidden means clipped:** `clip-path` leaves nothing to see or press but keeps the "⋯" in the
  tab order; the time also takes `visibility: hidden`, so a screen reader skips it.
- **A 300ms grace** (mouse only, CSS `transition-delay`): the "⋯" is above its message, so a mouse
  heading for it leaves the message on the way. Without it, a straight move from the left third
  of a message lost the button. Every chip has it, log lines too: one recipe.
- **A tap at the top edge** scrolls the feed just enough to show the chip (`setFeedScrollTop`, so
  it doesn't count as the reader scrolling for the read marker).
- **The "⋯":** the chip is 24px high, so the button keeps its 44px tap area by reaching *up*
  from the chip, never down over the message's words. It can only be pressed while the chip shows.
- **Byline:** wraps again, as on `main`. The margins that kept the time and "mentions you" clear
  of the "⋯" are gone.
- **Style guide:** the chip, and where the "⋯" now is.

An earlier round of this PR put each time inline after the last word. It moved no words, but it
forced a long peer name onto two lines, indented a wrapped time and nudged the log mark down.
Also rejected: reserving a column, floating over the row's own first line, and two recipes for
desktop and phone.

## How it was verified

All against this branch, on a private database and a server on :8163.

- Two e2e checks in `asset_peek.spec.ts`, over a log line and every kind of message at many
  lengths: on hover no word, name or row height changes, and the chip sits wholly above its row
  and is what a pointer finds there. Also: the first row under a day divider, at the top of the
  feed, has room for its chip. Both failed before the chip was built (there was none).
- A phone check (touch, 375px): tapped chips lie inside the feed with room around the time, in a
  scene span and on a "mentions you" row, and on a row scrolled to the top edge.
- A mouse and keyboard check: a straight move from a message's left edge to its "⋯" opens the
  sheet; the hidden chip is not what a pointer finds; Tab reaches the button and shows it.
- Both of the last two failed on a build with the grace and the tap scroll taken out.
- One older test there clicked "⋯" without hovering the message first. It hovers now.
- `chat.spec.ts` and `asset_peek.spec.ts`: 46 passed. `make check-fast`.
- The round-2 chips looked cut off at 375px. They weren't clipped: a message's chip had no right
  padding of its own, and on touch the "⋯" that stood in for it is gone. Fixed.
- Not run: `make test-integration` (no Go changed), the other e2e specs, and no real phone.
- Before (`main`) and after screenshots at 375px (tapped) and 1280px (hovered). By hand-run
  script at 375px: a second tap hides the chip, and the "⋯" never shows on touch.

## Behaviour changes to look at before merging

- **The chip covers the end of the row above** (accepted in the ruling), including a divider's
  rule, and the right end of a scene's "With …" line.
- **A chip lingers 300ms after the mouse leaves**, so two can show at once while sweeping down the
  feed. A pointer moving from a row onto its chip keeps it, so a name under it is pressed by
  coming from above or from the side.
- **A tap or click on a row at the top edge moves the feed** by up to 24px. Hover alone never
  does, so on desktop that one row shows no chip until clicked or scrolled.
- **"mentions you" now sits at the byline's right edge**, where the time used to push it left.
- **A log line's words have 8px more room** than on `main`, because the empty time column still
  cost its gap. A line whose text is near the edge wraps a word later.

## Open questions for the owner

None.

## Noticed, not fixed

- The ranking headline has no tap reveal, as on `main`: its time can't be shown on a phone.
