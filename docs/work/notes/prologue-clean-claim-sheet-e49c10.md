# Prologue cleanup: the claim sheet's logic is a module

Branch `claude/prologue-clean-claim-sheet-e49c10`, stacked on `claude/prologue-rounds` (PR #414).
One of the parallel cleanups before the design board redraws the Prologue's screens. No behaviour
changes; client only, no payload change.

## What changed and why

Component tests here can only render (`svelte/server`), so nothing inside
`ClaimChoiceModal.svelte` could be driven: the retry after a stale claim, the notes that outlive a
re-snapshot and the double-tap guard had no tests. The same shape of bug (a lost tap) had already
lived in a view.

- **`lib/prologue/claimSheet.svelte.ts`**: `ClaimSheet`, one per open sheet. It owns what the sheet
  shows (`shown`, the frozen copy of the table, and when it is re-taken), the form state, the steps,
  suggestions and rerolls, the claim, the stale retry, the note-keeping and the banner. It reads the
  page through `ClaimSheetInputs` (getters, so each prop is read where the component read it) and
  does its I/O through `ClaimSheetCalls` (suggestions, choose, refresh, submitted), so a test stands
  in for the server.
- **`ClaimChoiceModal.svelte`** (809 → ~540 lines, all markup and CSS now): builds a `ClaimSheet`,
  binds to it (`bind:name={claim.assetText}`) and calls it. The markup and every visible string are
  unchanged.
- **The stale retry** is `#afterStale`: `await refresh()` → re-snapshot → reconcile notes → load
  suggestions. The order is the `await`, not a `tick()`.
- **Effects:** three became one. What stays is the seed effect, which re-seeds when the `choice`
  prop changes (only a component can subscribe to a prop). The load-on-open effect is now `onMount`
  (it was an `$effect` with `untrack` just to say "once"). The effect that cleared "Still need…" on
  any draft change is gone: the module retires the note on the first read that finds the draft
  changed, and it stays retired until the next tap on Claim (`claimBlockedReason`). A letter typed
  and deleted does not bring it back.
- **`prologue/claimSheet.test.ts`**: 18 tests. Source guards in `ClaimChoiceModal.test.ts` pin how the
  component's effects track (see below).

## How it was verified

- `make check-fast` passes. `svelte-check` and the existing render tests (`ClaimChoiceModal.test.ts`,
  `prologueScreens.test.ts`, `prologueCopy.test.ts`, the source guards) pass unchanged.
- Every new test bitten with `make bite` (14 swaps, each fails only when broken): re-snapshot reseeds
  blank; note dropped for another asset / not kept for the same one; refresh not awaited; no banner;
  refresh on any error; suggestions refetched when they stand; the sheet following the live table;
  `submitting` set late; `submitting` dropped during the refresh.
- Prologue e2e against this worktree's own server (private DB, `:8192`): `prologue_claim`,
  `prologue_slots` (its stale-refusal test), `prologue_copy`, `prologue_screens`, `prologue_seeds`,
  21 passed.
- 375px before/after of the sheet in three states (open with suggestions, typed text, after a
  stale-claim refusal), from the `prologue_choosing` seed: identical except the example names, which
  are drawn at random.
- Not run: `make test-integration` (no Go change), the full e2e suite.

## Behaviour: what each case did before, and does now

- **Two quick submits send one claim.** `submitting` is set before the first `await`, so the second
  tap returns. Before and after. (`claim()` and `#submit()` both guard, so the two guards back each
  other up; a test can only bite the line that sets the flag.)
- **Another player's claim lands while the sheet is open.** Nothing in the sheet moves: `shown` is
  copied only on opening and after a refusal, so rows, typed text and example names stay, and the
  claim goes out with the outcomes the sheet showed. The server's 409 announces the change; the
  retry re-reads. Before and after.
- **The player submits while the refresh after a refusal is in flight.** Ignored. `submitting` stays
  true from the tap until the new table is read (the refresh is awaited inside the same `try`), so the
  button reads "…" and the tap does nothing. Before and after.
- **`tick()` is gone from the retry.** It was there so the page's reload reached the props before the
  re-snapshot. Props are live getters over the page's state, so they already hold the new table when
  `refresh()` settles; the e2e stale test and the after-stale screenshot agree.
- **"Still need: …" clears on a draft change as before, and stays cleared.** Review caught a first
  cut that compared the draft's value, so typing a letter and deleting it brought the note back. It
  is now retired for good by the first read that finds the draft changed (the footer reads it on
  every render), until the next Claim tap. Checked in the real component: tap, type, backspace, and
  the note stays gone; tap again and it returns.
- **Effects are not unit-tested.** The unit suite compiles for the server, where `$effect`,
  `$effect.root` and `flushSync` are no-ops, so the effect-tracking risk (the seed effect's `untrack`,
  the snapshot's `untrack`, the load running once) cannot be driven there. `ClaimChoiceModal.test.ts`
  pins the source shape instead, each guard bitten, and the e2e stale-refusal test covers the
  behaviour. Running client effects in unit tests would need a client-compiled test project (jsdom or
  similar); I tried a custom environment and it still compiled for the server.

## Open questions for the owner

None.

## Noticed, not fixed

- If the parent ever reused the sheet for a different `choice` without remounting, the slots are
  re-seeded but suggestions are not fetched again (the load runs once, on open). `PrologueView`
  mounts the sheet only while a claim is open, so it cannot happen today.
- A failed suggestion fetch writes into the same banner a refusal uses, replacing its text.
- `PrologueView.svelte` is untouched: no prop was renamed.
