---
title: "Rankings: a podium button in the title bar opens Now and After-the-next-update boards"
order: 82
---

**Ruled 2026-12-01** on the private canvas, page `r15` ("Round 15 · rankings"), boards `R15-50-bar`
(the button), `R15-52-tab-after` and `R15-53-tab-now` (the sheet), `R15-24-marks` (the marks),
`R15-31-row13`, `R15-32-two-player`, `R15-33-shakeup` and `R15-54-early-hidden` (when). The private
decisions file has it under "Screen anatomy" → "Rankings". The Public Record does **not** change.

- **The button.** A podium (the house `LogMark` podium drawing, 20px, secondary) in
  `table/TableTitleBar.svelte`, between the title and Help: Home · title · podium · Help, on every
  pane. Keep the title centred (a 44px spacer after Home balances the extra button). `aria-label`
  "Rankings". It appears once all three tracks are set (the Prologue's closing on), and is absent,
  not disabled, before that.
- **The sheet.** Slides up like Help (`RetinueSheet`, the way `HelpButton` hosts its sheet, so it
  never darkens the chat), titled "Rankings". The board is the existing `TrackBoard`
  (`showCards={false}`, dummies as empty slots, no ordinals).
  - While an update is ahead (Prologue closing through row 12): two chips, "Now" first, then
    "After row 4" / "After row 8" / "After row 12" for the next update. It always opens on Now.
  - From row 13, through the Shake-Up and game over: Now only, no chips. In the Shake-Up the board
    follows each bump as it lands.
- **The After board** marks each player who moves, counted against Now, with `plans/RankMark`'s
  arrows in secondary at the right edge of their piece: ↑ / ↓ for one place, the double arrow for
  more than one. No "=" on this board. Places count among players only, so a climb over a dummy is
  one ↑ (as `realPlace` already counts for the plan page).
- **Under the After board,** and only there, a warning `Notice`: "This can change if anyone prepares
  another plan before row 5." (row 9, row 13 for the later updates). It sits *below* the board so the
  board never moves when the chips flip; Now has nothing below its board.
- **Server.** The projection is game-wide (it depends only on plans already prepared), so every
  player gets it, not just the focus player through `plan-eligibility`. Reuse
  `handler/ranking_projection.go` (`newRankingProjection`, `Rankings()`); expose the projected board
  with its `after_row` wherever the client already reads the rankings, and keep it live when a plan
  is prepared or an update lands. The plan page's own `projection` field can go once nothing reads it
  (see `plan-prep-help-row`).

Suggested model: Sonnet (a new server field kept live over the websocket, and a title-bar change on
every pane). Done looks like: at 375px on row 3 with plans prepared, the podium opens the sheet on
Now; "After row 4" shows the moved players with arrows and the warning under the board, and the
board's pieces sit at the same height on both chips; on row 13 and in the Shake-Up there are no chips;
in the Prologue before the closing there is no podium.
