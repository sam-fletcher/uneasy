# Watching and handing off board

A design session: no product code. The owner ran the board on its own private canvas (pages `p1` and
`p2`). It started from a playtester who couldn't tell whether their Prologue turn was over, and the
owner's worry that the grey watcher's copy (#397) didn't read as read-only at a glance.

## What changed and why

- **Answered and deleted:** `watcher-grey-status-words` (meaning-coloured words keep their meaning,
  muted with everything else) and `prologue-own-claim-window-copy` (the copy starts at once).
- **Three build items:**
  - `next/watcher-copy-fade.md`. A copy keeps the actor's own colours and is muted as a whole by 50%
    grey and 80% opacity, replacing the grey words. The viewer's own parts never fade.
  - `next/watcher-ping-row.md`. "Ping me when it's my move ›" above a copy when this device won't get a
    push; it opens the Profile's notifications section.
  - `next/prologue-claim-hand-off.md`. After your own claim the copy starts at once, and the claim's
    first chat line names the tile.
- **One question for the Motion board:** `questions/motion-own-claim-to-copy.md`, how the switch from
  your own screen to the faded copy moves.
- **Proposed and rejected:** a line of your own above the copy ("Nothing needs you now…"), a who-line
  prefix, a "You're watching carol's screen" label, a claim summary at the top, a recessed panel, a
  status bar, half and 40% opacity (unreadable), and grey alone (still looks live). The owner found the
  lines reasonable one by one but too much stacked together; the ping row is the only new text.
- The rulings, what lost and why, and the accepted contrast cost (the faintest text drops under the
  usual floor inside a copy) are in the private decisions file under "Screen anatomy" → "Several
  players acting", in the 2026-12-08 block.

## How it was verified

`make check-fast` (it includes the tracker check). Nothing else ran, since there is no code. The
board's screenshots are the real screens: #397's build on a private server, with the candidate CSS
injected per shot.

## Behaviour changes to look at before merging

None. The repo changes are tracker files only.

## Open questions for the owner

None. The Motion question is for the Motion board.

## For the build sessions

- The fade can't sit on a wrapper that holds one of the viewer's own parts: opacity and filters can't
  be undone by a child. Four plans nest an own part inside a copy today (`data-watching='off'`).
- `watcher-copy-fade` lands first; the ping row sits above it and the claim hand-off relies on the fade
  being the "done" signal.
