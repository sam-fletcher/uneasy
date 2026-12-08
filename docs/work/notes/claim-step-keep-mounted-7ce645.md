# Claim sheet: keep a shut step's body mounted

Branch `claude/claim-step-keep-mounted-7ce645`. No tracker item (the brief was
the whole spec), so no file in `docs/work/next/` was deleted or added.

## What changed and why

Owner report: in the Prologue claim sheet, a player rerolled the suggested
examples, opened another step to check something, and came back to find the
reroll had reset to the first example. The sheet keeps one step open at a time
(the step ledger exists because a filled claim is about 1,150px tall), so
opening another step shuts this one.

Cause: `ClaimChoiceModal.svelte` drew a step's body only inside `{#if isOpen}`,
so shutting a step unmounted it. The card picker's "which example is on show"
is local state in `SuggestionPicker`, so a remount reset it to the first
example. The asset step's `AssetCreationForm` fetched its name and marginalia
pools on mount, and the server shuffles each response, so a remount also gave
a new order. Typed text was never lost (it is bound to modal state).

Fix: the body is always rendered and hidden when its step is shut
(`hidden={!isOpen}`). Nothing else about the ledger changed: one step open at a
time, the header toggle, and the Next button all behave as before. The
`aria-controls` target now always exists, so it is always
`step-body-${idx}`. `nextStep` moved up beside `isOpen` and `cardSlot` (Svelte
allows `{@const}` only directly inside a block, not inside an element), so it
still computes for every step. Take rows are unchanged.

`SuggestionPicker.svelte` and `AssetCreationForm.svelte` are untouched.
`ClosingStage.svelte` is untouched.

## How it was verified

Against this branch's code:

- `make check-fast`: passed (lint, Go unit, svelte-check, Vitest, hooks,
  tooling, tracker, repo lint).
- Unit: `ClaimChoiceModal.test.ts` (three new guards: body always rendered and
  `hidden={!isOpen}`, body not inside an `{#if isOpen}`, `aria-controls` target
  always named) and `shared/disclosure.test.ts` (its source guard for the claim
  steps moved to the new markup). With the HEAD modal restored, the new guards
  and the disclosure guard fail (4 failures); with the fix, all pass.
- e2e on a worktree server (`:8192`, private database
  `uneasy_claude_claim_step_keep_mounted_7ce645`):
  - `tests/e2e/disclosure_rows.spec.ts`: the existing claim-step test now
    asserts a shut step keeps `aria-controls` and that the element it names is
    in the DOM and hidden. A new test, "a claim step keeps its reroll position
    and what was typed when another step is opened", reroll-walks the asset
    name twice, types a name, shuts the step, reopens it, and checks the same
    example and name and that no `/asset-suggestions` GET fires on reopen.
  - `tests/e2e/prologue_claim.spec.ts`: unchanged, passes.
  - Bite check: with the HEAD modal, both tests in `disclosure_rows.spec.ts`
    fail (the new `aria-controls` assertion, and the example reads
    "Saltmere Harbour" where the rerolled example "Briggs' Bludgeonry & Co."
    was expected). With the fix, all three pass.
- Browser at 375px (own server, claim sheet "In the Capital", Hailing From):
  - Fix: reroll the asset name twice, type "Hollow Crown", open the peer step
    (a fresh card, not a take), reroll it once, press Next (opens the resource
    step), reopen the peer step: same example. Reopen the asset step: same
    example and name. Hidden bodies compute `display: none`.
  - Before (HEAD modal, same game): reroll twice, shut and reopen the step:
    the example reset from "The Highland Manor" to "The Glass Wells". Bug
    reproduced.
  - Screenshots are in the session scratchpad, not in the repo.

Not run: `make test-integration` (no Go code or API changed) and the full e2e
suite (only the two specs that drive or touch the claim sheet). Only those
two specs use the claim modal; `grep` of `tests/e2e` found no locator that
would match a hidden step body twice (`getByPlaceholder`, `.sp-input`,
`.sp-example`, `getByText` on step titles). The worktree server is stopped; its
private database is kept.

## Behaviour changes to look at before merging

- Every claim step's body is now in the DOM from the moment the modal opens,
  not only once that step is opened. The card pickers were already fed their
  pools up front by `loadSuggestions`; the asset form is the step that opens
  first, so its pools were already fetched at open. No extra request is made
  on open or on reopen.
- A shut body is `display: none` through the `hidden` attribute. No CSS in
  `tapRow.css` or the modal sets `display` on `.disclosure-body` or
  `.step-body`, so `hidden` takes effect (confirmed in the browser).
- An open tab on the old build keeps the old behaviour until reload. Claim
  drafts are not stored server-side, so nothing parked mid-claim is affected.
- Only the claiming player's screen is affected; no watcher copy draws this.

## Open questions for the owner

None.

## Noticed, not fixed

- The brief named `ClaimChoiceModal.test.ts:88-92` as the source guard for
  `aria-controls`. That guard actually lives in
  `frontend/src/lib/components/shared/disclosure.test.ts` (about line 89). The
  claim modal's own test file has no such guard, so the new guards were added
  there. Harmless, but the brief's pointer was off.
- The card-step reroll walks the pool locally and only refetches on wrap-around
  (`SuggestionPicker.svelte`). That is what made the reset visible: the local
  index was the only state the remount lost.
