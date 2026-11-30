---
title: "Redesign: preparing a plan becomes twelve disclosure rows"
order: 58
---

**Build from** the private canvas, page `r10` ("Round 10 · preparing a plan"): the rows in
`R10RowsShut`, `R10RowsOpen`, `R10RowsWatch` and `R10Words`, with the rank mark, the › row and the
equals sign from `R10RankShut`, `R10RankOpen`, `R10RankWatch` and `R10HeadsRules`.
The rulings are in the private decisions file, "Screen anatomy" → "Preparing a plan" (2026-11-29).
Where the boards and the rulings differ, the rulings win: the boards record the rounds as they went.

**Starts after** the "someone else's pick" build (the theirs state on the shared chip and asset card)
has merged, because the watcher's copy of the open form uses it.

Replaces the three-column card grid in `components/PlanPanel.svelte` and
`components/plans/planPanel.css`:

- **Rows.** Each plan is a disclosure row (`ChecklistRow` / the `tapRow.css` recipe) under Power,
  Knowledge and Esteem sub-headings, plans in sheet order. No subtitle unless the plan has been
  prepared ("Prepared by" and the preparers' shapes and names). Beside the chevron: the delay
  ("4 ROWS", "BY VOTE", "AT TARGET"), the orange "⚠ FINALE" warning, or for a plan you can't pick
  the reason word (CAN'T FIT, BLOCKED, PREPARED, NO TARGET, CENSURED, ATTEMPTED) on a faint row
  that opens on one plain sentence. The server's reasons in `handler/plans.go`,
  `handler/eligibility.go`, `handler/finale.go` and Make Demands' hook are written for developers:
  return a code per reason and let the client word it, or reword them there.
- **Opening is picking.** One row open at a time. The open row: the full description, "Resolves
  on row N", the form, and a main button naming the plan ("Prepare Spread Rumors"). No tick, no
  frame. The hover-highlight of the target row on the record stays.
- **Refresh** is its own section: a REFRESH sub-heading over one "Refresh N assets" row reading
  NOW, opening on a sentence and its own main button. The "OR" divider and the secondary button go.
- **The rank mark** at the start of each row you can pick: ↑ (or a double ↑), ↓, `=` where the plan
  stops a fall you'd otherwise take, nothing where your rank comes out as it would anyway. It's the
  next rank update only, from the plans already prepared, in secondary. None once no update is
  ahead. Compute it on the server by running `applyRankingSwaps` (`handler/ranking.go`) on a copy of
  the board twice, without and with the player's token, so the rule lives in one place; add the
  result to `plan-eligibility`. Each mark needs an accessible name ("climbs one", "holds", …).
- **A › row "Projected rankings"** near the top opens a slide-up panel, like Help. Until
  `public-record-rankings-panels` lands it can hold the projected track board alone, or be left
  out; ask the coordinator.
- **The headings** (`R10HeadsRules`): each track name, and REFRESH, centred in deep gold with a
  hairline either side. On Power's line only, RANK at the left over the marks and DELAY at the
  right over the delay words, both in secondary. No heading over the plan names.
- **The watcher** sees a 1:1 copy: the focus player's open row, rank marks and reasons, the form's
  picks grey, no main button, and may open other rows to read them. Today `plan-eligibility`
  answers for the player asking, so a watcher sees their own eligibility; it needs the focus
  player's (eligibility is public information: plans and ranks are on the table).

Verify at 375px as the focus player and as a watcher, at row 1 (Make Demands has no target), mid
game with a BLOCKED plan and a defended rank, and at row 10 under each ending (CAN'T FIT, FINALE).
