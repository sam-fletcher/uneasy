# Spread Rumors: each "hide the source" step holds a piece of the source

## What changed and why

- Each hide-the-source step in Spread Rumors now has a text box, pre-filled with
  the sentence the server writes today. The owner's ruling of 2026-12-06 (p.69)
  lets a player split a hidden source across assets, and the player needs to
  word each piece, so the step must offer a box to edit.
- The box starts from the same sentence the server writes: "You were the source
  of the rumor: “…”", or "<name> was the source of the rumor: “…”" when a Make
  Demands winner hides the preparer's source. On a mar it quotes the
  counter-rumor. The helper `hideSourcePrefill` in
  `frontend/src/lib/components/plans/rumors/shared.ts` builds it.
- An unedited box sends `''`, so the server writes its own sentence. This matters
  because the pre-fill can run past the 1000-character secret cap for a long
  rumor, and today's server default is never refused. `hideSourceSendText` does
  this. The server's blank-to-default fallback stays, for a tab still open on the
  old code.
- While two or more hides remain, a muted line says the source may be split
  between assets. For a stand-in it names the preparer's assets. It is not shown
  for the last hide.
- A watcher's copy draws the box empty and disabled, with no hint (`ctx.copy`).
- The box's text lives in component state only. It is never sent to the table,
  the plan snapshot or a live draft.
- The Go side changes only a comment in `handler/plan_spread_rumors_routes.go`,
  pointing at the frontend copy of the sentence. The server already accepted
  `secret_text`.
- New tests: `frontend/src/lib/components/plans/SpreadRumorsHideSource.test.ts`
  (component and helper cases), and
  `TestSpreadRumors_Make_HideSourceSplitsAcrossTwoAssets` in
  `handler/plan_spread_rumors_integration_test.go`.
- The tracker item `docs/work/next/rumors-split-hidden-source.md` is deleted.

## How it was verified

Against this worktree's own code:

- `make check-fast`: passes. svelte-check 0 errors, Vitest 188 files / 3803
  tests, Go unit tests, lint, tracker check.
- Component test, before the change: the new `SpreadRumorsHideSource.test.ts`
  had 6 of its 8 cases failing, with no box and no hint on the page. The two
  that passed (a non-actor draws no box; the hint is gone for the last hide)
  were guards. The two helper cases were added later, after the change.
- `make test-integration` on the private database `uneasy_claude_rumors_split_source_dddcb6`:
  passes. The new integration test passes on the unchanged server as well,
  because the server already accepted `secret_text`. It locks that contract.
  Checked that it bites: with the server ignoring `secret_text`, it fails on
  both pieces (the default sentence is stored instead). The code was restored
  afterwards.
- `frontend/tests/e2e/spread_rumors.spec.ts`: 6 of 6 pass against the worktree's
  own server on port 8192 (`E2E_BASE_URL`), run after the last build. No step
  needed changing: the spec's hide steps press the button with the box unedited.
- 375px screenshots, before and after, of the hide step with two hides remaining,
  as the preparer (alice). Before: no box. After: the box with the pre-filled
  sentence and the split hint.

Not run or not looked at:

- The full e2e suite. Only `spread_rumors.spec.ts`.
- A stand-in's screen and the mar screen were not screenshotted. The component
  tests cover their pre-fill text.
- A watcher's copy was not screenshotted. Its empty box comes from the same
  `ctx.copy` gate as the other copy controls, and the component test covers it.
- Typing an edit in the browser and submitting it was not driven. The send path
  for an edited box is covered by the helper unit tests and by the integration
  test, which sends typed `secret_text`. The UI path is not exercised end to end.

## Behaviour changes to look at before merging

- The hide step now shows a text box ("What the Secret says") above the Hide
  source button. The button stays disabled until an asset is picked and the box
  is not blank.
- An unedited box stores exactly what it stores today.
- An edited box is trimmed and stored verbatim. Typing stops at 1000 characters,
  the same cap as the rumor. The pre-fill is not cut down to the cap, so a long
  rumor's unedited pre-fill sits above it. The player has to trim an edited
  pre-fill below 1000 before the server accepts it. The server's message then
  shows in the panel's error line. Nothing disables the button for that case.
- The typed text is local state only. A reload gives back the pre-fill.
- A game parked mid-hide shows the box at its next hide step. No migration, no
  payload change.

## Open questions for the owner

- The box's label "What the Secret says" is mine; the brief gave no label. It is
  filed as `docs/work/questions/rumors-hide-box-label.md`.

## Noticed, not fixed

- Nothing outside scope was found.
