# Hand-over: three small display rulings (2026-12-03)

Branch `claude/round1-small-ui-8942ab`. Display only, no server change. It builds the three rulings the
owner made on 2026-12-03 in one item (`round-1-small-ui-rulings`, deleted here): Liaise's last heading, the
Ready footer, and Make Introductions' used fates.

## What changed and why

1. **Liaise's last phase heads its step "the parting"** (`lib/plans/stepLabels/clandestinely_liaise.ts`). The
   book's question "When will I see you again?" was a title for the reader, not a heading that is true for
   everyone it names. The `BOOK_TITLES` exception in `stepLabels.test.ts` is gone, so the no-"you" test covers
   every label. I also added a "not a question" case to that test, because the ruling says "no question".
   The phase's own section still finds itself by its opening sentence (the e2e helper's `PHASE_SENTENCE`), so
   nothing else about the phase changed.
2. **The Ready footer** (`DiceRollPanel.svelte`): "N of M ready" is dropped from the tally, which is now
   "N aid · N interfere". For the one viewer who is the last player still to ready, a second footer line says
   "Readying now rolls the dice." "Opposing leverages will unready you." stays.
   The viewer is last when they are a participant, not ready, owe no Make Demands decision, and every other
   participant is ready. A watcher is never a participant, so never last.
3. **Make Introductions' used fates** (`introductions/ResolvePeer.svelte`, `introductions/shared.ts`): a fate
   already given is a greyed chip (the shared `.chip[aria-disabled='true']` recipe in `shared/chip.css`, so no
   new class) and its label names the peer who received it: "Delayed · Lady Vane". The strike-through is gone.
   `usedOutcomes` is now a `Map` from outcome to peer name; it still answers `.has`, so the other readers
   are unchanged. `.fate-used` had no users left after the chip change, so I retired its rule in
   `planPanel.css` and its `sharedRecipes.test.ts` entry.

## How it was verified

Against this branch's code (its own server on a private database, `uneasy_round1_small_ui_8942ab`):

- `make check-fast`: passed. Svelte-check 0 errors; Vitest 166 files, 3360 tests; Go unit and lint; tracker-check.
- Unit tests for the touched files: 381 passing. Each new test bites: I broke each change in turn (last-to-ready
  forced true, the receiver dropped from the chip, the old label restored) and the matching tests failed.
- `make test-integration` on its own database (`uneasy_round1_small_ui_8942ab_it`): passed (exit 0).
- e2e against my own server (`E2E_BASE_URL` on port 8197): `clandestinely_liaise.spec.ts`,
  `make_introductions.spec.ts`, `make_demands.spec.ts`: 37 passed, 0 failed.
- 375px screenshots, before (origin/main, its own server on 8196) and after (this branch, 8197), on one database:
  - the dice roll as pia, last to ready, and as pia when not last, and as otto, who is ready (`shot.mjs`);
  - Make Introductions' fates step as the preparer otto, with one fate settled (`shot.mjs`);
  - Liaise's parting as alice, the actor, and as carol, a bystander (a throwaway Playwright spec, not committed).

Not verified: the watcher's copy of the roll (a watcher is never last, so the footer is shown only to the
participants; I checked this in the unit test, not in a screenshot). The Make Introductions copy for the
watcher was not screenshotted; its markup is covered by the existing `MakeIntroductionsPanel` test.

## Behaviour changes to look at before merging

- The "Readying now rolls the dice." line sits as its own footer line under the tally, not beside the Ready
  button. The item names the footer as the place, so I followed it.
- The last-to-ready line is not shown while the viewer owes a Make Demands decision, because there is no Ready
  to press yet.
- The peer's name in the used-fate chip is drawn as plain text, as the ruling's example reads. Peers are not
  assets here, so I did not use the asset-name styling.
- The Liaise heading is now "The parting" (capitalised by the heading), and the Waiting-on line reads
  "Waiting on <name>. The parting".

## Open questions for the owner

None from this item.

## Noticed, not fixed

- `plandriver force` logs in as the default players (`alice,bob,carol`) unless given `-players`, so forcing a
  game with other names fails with a 403 "not a member of this table". `setup` takes `-players`; `force` needs
  it too, and the docs say so nowhere.
