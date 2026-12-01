# Rankings board (round 15)

A design session: no product code. The owner ran the rankings board on the private canvas, page
`r15`, in two rounds.

## What changed and why

- **The frame changed.** The brief was Current and Projected rankings panels on the Public Record.
  The printed game keeps no ranking track on its Public Record sheet: each plan sheet prints its own
  ranks beside its four plans. Shown a podium button in the title bar as one option, the owner chose
  it and dropped every change to the record: one tap from any pane beat a door on one pane.
- **Answered and deleted:** `next/public-record-rankings-panels.md` (replaced by the items below)
  and `questions/rank-mark-when-pick-changes-nothing.md` (no mark on a pick that changes nothing).
- **Three build items:**
  - `next/rankings-sheet.md`. Podium in the title bar, a "Rankings" sheet with "Now" and
    "After row N" chips while an update is ahead (Now only from row 13), arrows on whoever moves, a
    warning under the After board. Needs the projection sent to every player, not just the focus
    player.
  - `next/rankings-new-dot.md`. A blue dot on the podium when the ranks update, stored like the Laws
    and Rumors markers.
  - `next/plan-prep-help-row.md`. The plan page's "Projected rankings ›" row goes; a help row for the
    whole preparation stage takes its place, with the rank marks as a legend at its foot. Also the
    rank-mark fix and "two arrows = more than one place".
- **The help wording** went through two drafts. The owner rejected the first as a wall of text about
  the mechanism; the ruled version says what preparing does, in players' words, and never mentions
  the bookkeeping the app hides (tokens, tracks, sheets). The text is in the build item.
- The rulings and what lost are in the private decisions file under "Screen anatomy" → "Rankings";
  the "Preparing a plan" rank-mark bullet is amended and its "Projected rankings" bullet superseded.

## How it was verified

`make tracker-check` and `make check-fast`. Nothing else ran, since there is no code. The as-built
shots on the board came from seeded dev games at 375px; the projected boards' moves were checked
against `plan-eligibility`'s output for the same game.

## Behaviour changes to look at before merging

None. The repo changes are tracker files only.

## Open questions for the owner

None from this board.

## Noticed, not fixed

- `plan-eligibility` omits `projection` on its main-event-only and no-peers early returns, so the
  plan page's sheet never opens there. Moot once `rankings-sheet` moves the projection to every
  player, but worth checking that the new field has no such gap.
- No way into the rankings from the Shake-Up was ruled for now; if playtesters choosing a bump ask
  who they'd pass, reopen it.
