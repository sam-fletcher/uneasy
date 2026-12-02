# Shell, dots and Help board (round 19), the shell half

A design session: no product code. The owner ran the board on the private canvas, page `r19`, in two
rounds. It covered the app's shell (the update banner, the connection warning, sheets, the chat's
"Speaking as" picker, the profile page), the blue "new" dots, and the Help panel. The owner ruled the
shell and the dots, and chose to take Help up separately, so this PR holds only the first two.

## What changed and why

- **Answered and deleted:** `update-banner-tint`, `connection-notice-look`, `sheet-grab-bar`,
  `chat-picker-chevron-direction`, `profile-finished-unread`, `seen-across-devices-choices`,
  `own-writes-not-new`, and the item `retire-surface-sunken` (folded into `app-strips-on-top`; the
  rank strip had already moved off the token in #225).
- **Three build items:**
  - `next/app-strips-on-top.md` (Sonnet). Both strips about the app (the update banner and the
    connection warning) stand on the raised grey. The warning moves to the very top of the screen,
    above the banner when both show, because under the player row it implied the chips were still
    live. It shows after 6s, not 5, and "Try now" stays live. Then the sunken grey is deleted.
  - `next/finished-table-shows-unread.md` (Haiku). A "Game over" row shows the dot and "N unread".
  - `next/chat-divider-after-hidden-window.md` (Haiku). A docked Chat's divider moves with the dot
    once the window was hidden.
- **Ruled as built, so no build:** sheets get no grab bar. The picker's chevron points down when shut
  and up when open, though its menu rises; a chevron says shut or open, never where content lands.
  The dots agree across devices by re-reading on return, with no live push. The divider moves with the
  dot. Your own writes are never new to you.
- **Deferred:** telling a refused socket (401/403) from an outage, so a signed-out player gets a
  sign-in prompt instead of "Reconnecting…" forever. It needs a server hint first, and is recorded
  privately under deferred designs.
- The rulings and what lost are in the private decisions file under "Screen anatomy" → "The shell
  and the unread dots".

**Parallel builds:** `finished-table-shows-unread` touches only the profile row and can run beside
either of the others. `app-strips-on-top` and `chat-divider-after-hidden-window` both edit the table
page, so run them one after the other.

## How it was verified

`make tracker-check`. Nothing else ran, since there is no code. The as-built shots on the board come
from a seeded dev game at 375px. The connection warning was reached by closing the socket in
Playwright after load. The update banner is inert in a dev build, so it was inserted by script with
its own markup and styles.

## Behaviour changes to look at before merging

None. The repo changes are tracker files only.

## Open questions for the owner

None from the shell half. Help is still open (below).

## Help, for the separate pass

All six tabs are shot at 375px on `r19` row 7, with proposals in rows 8–10 that the owner hasn't
ruled on. `next/help-panel-polish.md` and `next/help-dice-fills.md` stay as they were. What the shots
found:

- **Rankings tab: the player-row example is broken.** The chips render as giant overlapping circles
  over an oversized warning triangle. Its words also describe the marks from before round 14 (a
  triangle on every chip). The proposal moves the example to Goal as a real row, with a line each for
  the clock, the red badge and the blue dot, and adds a line pointing at the podium.
- **The rank strip** in Help shares `rankStrip.css`, so it follows round 18's ruling (no box, a line
  above and below) when that lands.
- **Dice:** the proposal draws the example like the live roll ("For" / "Against", plain dice, plain
  "help" and "interfere"), which settles `help-dice-fills`.
- **Assets:** the example is the retired tile. The proposal redraws it as the one asset card (#225
  has now landed it).
- Goal, Public Record and Plans looked fine.

## Noticed, not fixed

- The profile's top rows can show several tables titled "Row 1" with the same three players (a dev
  account with many seeded games). Real players won't hit this, but nothing tells two such rows apart.
