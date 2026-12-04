# festivity-difficulty-d03331

## What changed and why

Owner ruling of 2026-12-03 (Host Festivity's difficulty piece sits in each guest's own roll step, above the Roll button): every guest rolls against the same figure, the host's esteem status, so the piece goes above the button in each guest's roll step, the same piece every other rolling plan shows. The number leaves the button, because the piece now says it.

1. **The piece.** `SocializingTurn.svelte` renders `<PlanDifficulty {plan} {ctx} />` as the first element of its `{#if myRollID == null}` branch, above the held note ("Waiting for … to finish their roll…" or the insisted-mar note) and the Roll / Opt out buttons. `PlanDifficulty` is the shared piece; `lib/plans/difficulty.ts` already handles `host_festivity` (the host's esteem rank, labelled "hard"), so that file is untouched.
2. **The button.** It reads "Roll" (busy: "…"). The `difficulty` prop is replaced by `ctx`, which the piece reads the host's rank from. `HostFestivityPanel.svelte` passes its `ctx` down and loses its `difficulty` derivation and the `esteemRank` and `rankings` helpers that only fed it.
3. **Who sees it.** A guest with no roll and no outcome, while the game waits on them. The piece is inside the `myRollID == null` branch, so it is drawn only until that guest's own dice land, when the roll stage replaces the turn. The host never rolls, so she sees it only in the grey copy of the first waiting guest's screen, which needs no code of its own. A guest who has opted out or rolled does not see it.

## How it was verified

Against this branch's code:
- `make check-fast`: exit 0. svelte-check 972 files, 0 errors, 0 warnings. Vitest 171 files, 3476 tests. Go unit, hook suites and the tracker check all passed.
- `make test-integration` on the private database `uneasy_claude_festivity_difficulty_d03331` (not `uneasy_test`): exit 0.
- `tests/e2e/host_festivity.spec.ts` on a private server (port 8196, this worktree's cwd, private database): 12 of 12 passed. A first run against the same port failed because another session's server already held it. Those results were discarded.
- Screenshots at 375px, before and after, against the private server (the two components reverted and rebuilt for "before"). Each was opened and read:
  - A guest about to roll (bob): before shows "Roll · difficulty 2" with no piece; after shows the piece (rank EST 4, difficulty 2 highlighted) above a plain "Roll".
  - The host watching that guest (alice's copy of bob's screen): before shows the greyed "Roll · difficulty 2"; after shows the same piece above a greyed "Roll".
- The e2e spec was run against the old code too. It failed at the first renamed button (`Roll`, exact), so the new piece assertion was never reached there. That is a rename failure, not proof the piece assertion itself bites.

Not run:
- `make test-e2e` at the default ports, and any spec other than `host_festivity`. `git grep` finds the old "Roll · difficulty" label only in this spec and in `planPanelsC.test.ts`, both updated, so no other spec asserts it.
- No desktop width. Only 375px was checked.

## Behaviour changes to look at before merging

- The Roll button reads "Roll" and no longer shows the number. The number sits on the piece above it.
- The piece also shows while a guest's turn is held (another guest's roll is open, or the host owes an insisted mar). It appears above the held note, which is what the ruling asks for.
- Unlike the other rolling panels, this one does not call `diceNotYetLanded`. Its gate is the `myRollID == null` branch instead, which is equivalent for a guest whose roll is open or resolved.
- The button's accessible name changed from "Roll · difficulty N" to "Roll".

## Open questions for the owner

None. The piece's placement, its held-state behaviour and the button label follow the 2026-12-03 ruling as written.

## Noticed, not fixed

- `SocializingTurn` already sits in a `.choices-section`, and `PlanDifficulty` wraps itself in another. The 375px screenshots show no visible spacing problem, but the nesting is worth a look in a later layout pass.
- `planPanelsC.test.ts` builds its `ctx` with `as never`, as the rest of that file does, so a missing context field would not be caught by the type checker.
