# Plan preparation: help row replaces "Projected rankings ›", and no mark on a pick that changes nothing

Item: `plan-prep-help-row` (deleted from `docs/work/next/`). Ruled by the owner
on 2026-12-01 (Rankings, round 15). Built against `main` at 225097af.

## What changed and why

- **The › row and its sheet are gone** (`PlanPanel.svelte`). The rankings
  open from the podium in the title bar (PR #201), so the placeholder row went.
  Removed with it: the `projection` and `projectedRankings` derivations, the
  `projectedOpen` state and its reset, the slide-up sheet, the `TrackBoard`,
  `RetinueSheet`, `ChecklistRow` and `LogMark` imports, and `.projected-sheet`
  in `planPanel.css`.
- **`projection` is off `plan-eligibility`** (`handler/plans.go`, the
  `PlanEligibilityResponse` type in `api/types.ts`). Nothing read it except
  the removed sheet. The rank marks still come from the same run of the update
  on the server. A tab on the old code already handled a null `projection`, so
  a missing key is safe too.
- **The help row** (`PlanPanel.svelte`, `plans/PrepareHelp.svelte`): a
  `shared/HelpDisclosure` titled "How preparing a plan works", shut by default,
  where the › row was. Its body is the owner's wording, verbatim, with the
  podium drawn inline (`LogMark family="ranking"`, named "the Rankings button")
  and a three-line legend drawn with `RankMark` (up with shift 1, down with
  shift 1, hold). The ↑ line reads "You'll gain a rank". The copy contains no
  "token", "track" or "sheet".
- **The window** is `currentRow <= 12` on the client. It matches the server's
  `nextRankingUpdate`, which gives the rank marks their rows. Row 13 has no
  marks and no help row.
- **One rank-mark case, in the plan-row path only** (`handler/ranking_projection.go`,
  `Mark`). When preparing the plan leaves the player in the same place as their
  already-prepared plans do, and that place is higher than now, the mark is
  none. "Falls even so" stays ↓. The case is not in `rankMarkFor`, because
  `Board()` calls it with `without == with` on purpose, and the After board
  must keep marking who climbs.

## How it was verified

Against this branch's own code:

- `make check-fast`: passed (svelte-check 0 errors and 0 warnings, Vitest 2955
  passed, Go vet and unit tests, tracker check).
- `make test-integration` on a private database (`uneasy_claude_plan_prep_help_row_3e89ae`):
  passed. It includes the reworked `plan_eligibility_projection` test, which now
  reads the After board from `/rankings`.
- **Each new test bites.** The Go mutations were run and restored: moving the
  none case into `rankMarkFor` fails `TestProjectedBoard_ClimberStaysMarkedUp`,
  `TestProjectedBoard_Moves` and `TestProjectedBoard_MovesSkipDummies`; disabling
  the case in `Mark` fails `TestMark_NoMarkWhenThePickChangesNothing`. The gate
  was mutated from `<= 12` to `<= 13`, and the row-13 e2e test failed.
- e2e (`plan_rows.spec.ts` with the new help-row tests, and `rankings_sheet.spec.ts`)
  against this worktree's server on :8192 with a private database: 10 of 10 passed.
  The old `plan_rows` and `rankings_sheet` specs never referenced the › row; a
  `git grep` found no spec asserting "Projected rankings". So only the new
  help-row tests were added.
- 375px screenshots, against this worktree's server (games 16, 19 and 17, seeded
  and played through the scene, with the `main` baseline from the dev container
  on :8080):
  - row 3, focus player, `main` (before): the › row sits above the plans;
  - row 3, focus player, after: the help row is shut, with no › row;
  - row 3, help row opened: the legend's three marks are drawn, and the podium
    is inline;
  - row 3, watcher's grey copy with the help row opened;
  - row 7, bob, whose prepared Chronicle Histories climbs him to the top of
    Knowledge: the other Knowledge plans show no mark. The Power and Esteem
    climbs keep their ↑;
  - row 13: no help row.

  Every screenshot was opened and checked before it was relied on.

**Not run:** the full `make test-e2e` suite (only the two row and rankings
specs ran), and a real phone. The 375px checks are the browser's emulation.
The `main` baseline was taken on the dev container's (:8080) game, which runs
`main`'s code.

## Behaviour changes to look at before merging

- A pick that leaves the player where their prepared plans already take them
  gets **no mark**, even when that place is a climb. It used to show ↑.
- `plan-eligibility` has no `projection` key any more.
- The help row shows on rows 1–12, for the focus player and for a watcher.
  A watcher can open it.
- The client repeats the window rule (`currentRow <= 12`) from the server's
  `nextRankingUpdate`. If the update lines ever move, both must change.

## Open questions for the owner

None. Every decision came settled in the item.

## Noticed, not fixed

- `PrepareHelp.svelte` cites the ruling in its header comment, as the rule for
  the copy requires. The item's "Blocking" paragraph says the block lasts "until
  every plan in that category has been prepared and the ranks update". The
  server clears the tokens only when every plan on the track has a holder,
  which matches. I did not check the timing of the lift against the rules book.
