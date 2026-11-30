# Redesign: preparing a plan becomes twelve disclosure rows

Branch `claude/redesign-plan-preparation-99010e`. Item: `next/redesign-plan-preparation` (deleted).
Rulings are in the private decisions file, "Screen anatomy" → "Preparing a plan" (2026-11-29).

## What changed and why

**Server, three commits, each pinned by Go tests.**

- `GET /plan-eligibility` returns a **code** per reason a plan can't be picked (`cant_fit`, `blocked`,
  `prepared`, `no_target`, `censured`, `attempted`, plus `no_peers` and `unranked` for the two defensive
  cases) beside the old developer `reason`, which prepare-plan still answers with. The checks and Make
  Demands' hook return one `ineligibility{Code, Reason}`; the client words each code.
- It answers for the **focus player whoever asks** and says whose in `player_id`, so a watcher's copy is
  1:1. Only the id is used, so the statement budget is unchanged.
- Each eligible plan carries `rank_mark` (`up`/`down`/`hold`/`""`) and `rank_shift`, and the response
  carries `projection` (the board after the next update, `null` at row 13). Both come from
  `applyRankingSwaps` on a copy of the board (`handler/ranking_projection.go`): once from what is
  prepared (the board), once more per plan with the player's token added (the mark). `runRankingUpdate`
  now starts from the same `rankingBoardOf`, and `isEngrailedLine` reads the shared line list.
  The Go tests pin the owner's mock game from the board, and hold the response to the real
  `runRankingUpdate` (projected board = the update's result; a climbing mark is a climb that happens).
- `ListPlanTokensByGame` now `ORDER BY id`, so "Prepared by" is in placement order (it had no order).

**Client.** `PlanPanel.svelte` draws twelve `PlanRow`s under Power, Knowledge and Esteem with the
RANK/DELAY headings on Power's line, one row open at a time (opening is the pick: no tick, no frame),
the delay word or reason word beside the chevron, a faint row opening on one sentence, the
FINALE warning, the rank mark (`RankMark`, stroked SVG with an accessible name), "Prepared by", and the
Refresh section (its row, picker and main button moved in from `MainEventView`; the "OR" divider and
secondary button are gone). A "Projected rankings" › row opens a slide-up panel holding the Prologue's
`TrackBoard`. A watcher fetches the focus player's eligibility, sees the focus player's open row (the form's
picks grey, no main button) and may open other rows to read them without shutting that one. All twelve
prep forms' main button now reads "Prepare <Plan>". Wording lives in `lib/planRows.ts`.

## How it was verified

- `make check-fast` and the full `make test-integration` on a private database, against this branch.
  Each new Go test was shown to fail with its fix undone (code constant, focus-player answer, projection).
- 375px screenshots, before (a build of `main`) and after, as the focus player and a watcher: row 1, row 8
  with a BLOCKED plan and `=`/↑ marks, row 10 under Smooth Landing (CAN'T FIT) and Explosive Finale
  (FINALE), the open blocked row and the Projected rankings panel (in the PR).
- The plan e2e specs touching preparation, and the new `plan_rows.spec.ts` (Refresh through the UI; a failed
  load leaves Refresh and offers Try again), run against this branch's own server.
- **Not run:** the rest of the e2e suite; desktop width. The "Prepare <Plan>" button text is pinned by a test
  that reads the source, not by a render of each form.

## Behaviour changes to look at before merging

- Preparation is no longer a card grid anywhere; the watcher now sees real rows, marks and reasons instead
  of a disabled skeleton.
- The Refresh section shows to watchers as "Refresh assets · NOW", opening on a sentence only (the
  focus player's picked count isn't broadcast, so there is no number or picker to mirror).
- The rank mark follows the board: final rank against **now**, counted in places among the real players
  (a swap across a dummy is one place). See the question file for the one case left open.
- The BLOCKED sentence says "it frees up once every Track plan has been prepared", which leaves out the case
  where you'd outrank the holder after a rank update (the ruling accepts it as "a shade early").
- A failed eligibility load shows Try again, and the answers reload when a plan is added or falls through
  (`lib/planEligibility.ts`), so ATTEMPTED and the marks follow a Make War that fails its delay vote.
- Wording I chose (the ruling left it open): the sentences and the mark names, in `lib/planRows.ts`
  (they're listed in the PR). "Resolves just before the plan it targets" and "Resolves on the row the delay
  vote settles" stand in where a plan has no fixed row.

## Open questions for the owner

- `questions/rank-mark-when-pick-changes-nothing`.

## Noticed, not fixed

- `public-record-rankings-panels` should replace this PR's placeholder panel; the projected board comes from
  `plan-eligibility.projection`, so it can reuse that, but "Current rankings" needs no projection.
- The focus player's open Refresh row isn't broadcast to watchers (the draft message carries a plan type only).
- A rank mark's accessible name leads the button's name ("Climbs one place…, Spread Rumors"); fine for the
  e2e specs, which click by text, but worth a screen-reader pass.
- `HelpContent.svelte` has its own `.plan-grid` (Help's plan list); untouched.
