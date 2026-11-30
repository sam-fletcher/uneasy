# Duel final roll: stop repeating what the bouts line says

## What changed and why

The final roll (`duel/RollPhase.svelte`) said the dice counts a second time, and it
said the tie's result in a full sentence. The bouts' finished line (`BoutsLine`, #161)
now states the counts once: "Bouts: hal won 2 dice, ivy won 4, 2 lost on a tie". By the
rule that a fact is drawn once and named elsewhere, the roll says only the take.

- `RollPhase.svelte`: removed the dice-pool sentence, the lost-on-a-tie block, the
  "The final roll" heading and its general sentence ("Accumulated dice from the bouts
  feed into the plan's dice roll."). Nothing is drawn while the dice are out, as before;
  once the roll lands the section is the take and its pick. The take's own sentence
  already names who takes from whom, so no framing sentence was kept, and the take has
  no subheading either. `.choices-header` is shared by about forty plan panels, so its
  CSS in `planPanel.css` stays; only this one use is removed.
- The take's copy (second pass, after the owner's wording review) calls the loser's
  stakes "staked assets", and "stake" is only ever a verb there: "bob may take 1 staked
  asset from alice, or spare them.", "alice takes 2 staked assets from bob", and the
  buttons "Take the staked asset" and "Take all 2 staked assets". Code identifiers are
  unchanged.
- `plans/stepLabels/propose_duel.ts`: the step label is now "take staked assets" for a
  make and "take staked assets or spare them" for a mar (was "claim the stakes" and
  "take the stakes or spare them"). `stepLabels.test.ts` and `waitingOn.test.ts` pin it.
- `BoutsLine.svelte`: the line is cut with an ellipsis at 375px, and the tie clause is
  what gets cut. When dice were lost, it now opens (a tap, as the "Rolled …" line does)
  to the one full sentence about the tie, the sentence the roll used to carry: "The
  final bout was a tie, so the 2 dice set aside were won by nobody and drop out of the
  roll." Shut by default; no disclosure when no dice were lost.
- `BoutExplainer.svelte`: the header comment said RollPhase is where the opponent's won
  dice interfere. The dice panel draws the roll; RollPhase carries the take after it.
- `propose_duel.spec.ts`: the take has no heading now, so its locators find the take's
  section by the sentence every take ends with ("Afterwards, every staked asset on both
  sides is leveraged."), in a `takeSection` helper. The final-tie test checks the roll for
  alice and bob (no pool, no "won by nobody").

The rule itself is still stated where it belongs: `BoutExplainer` says "If the last bout
ties, the dice are lost", and `BoutsPhase` says it on the last bout.

## How it was verified

Against this branch's own server (built from this worktree, port 8101, a private
database, dropped afterwards):

- `make check-fast` passed (Go, svelte-check, Vitest, hooks, tracker).
- `make test-integration` on a private database passed.
- `propose_duel` and `host_festivity` e2e (23 tests) passed against 8101.
- Vitest, plan panels: 814 passed, including:
  - `RollPhase.test.ts`: draws nothing while the dice are out; the take and its pick
    with no repeated counts, for the actor and a watcher; the same when the preparer
    won no dice.
  - `boutsScreen.test.ts`: the detail opens to the full tie sentence and is shut by
    default; the preparer-won-no-dice tie; no disclosure without a tie.
- **Prove it bites:** with `BoutsLine.svelte` and `RollPhase.svelte` restored to the
  previous commit, four of the new tests fail (the detail, the no-dice case, the
  heading and the take).
- Second pass (wording): `make check-fast` passed again; `propose_duel` and
  `host_festivity` e2e (24 tests, on the branch rebased onto main at 5469e28f) passed on 8101; the affected Vitest suites
  (duel, step labels, `waitingOn`, sub-headings, plan panels C, buffets) passed, 509 tests.
  The "prove it bites" check was run on the first pass only; the second pass changed
  copy and a label, and its tests pin those strings.
- Screenshots at 375px, retaken after the wording pass, with the bouts line's detail
  opened where a tie was involved: a mar after a tied last bout as the winner (bob) and a
  watcher (carol); a make with a pick as the winner (alice) and a watcher (carol). They
  are on the PR, not in the repo. The PR's "before" shots are the previous roll, with its
  heading.

Not run: the rest of the e2e suite, and a non-tied game's roll screen.

## Behaviour changes to look at before merging

- The final roll no longer has a heading or any sentence before the take. The open step
  still carries its own heading while the dice are out.
- The bouts line on a tied game can be tapped open to show the tie sentence.
- The take says "staked asset(s)" and has no subheading. A make's step label reads "take
  staked assets"; a mar's reads "take staked assets or spare them".
- A roll with no dice no longer says so ("Neither side won a die…"); the bouts line says
  "won no dice" for both sides.

## Open questions for the owner

- [Should a finished line that can run long wrap instead of being cut at 375px?](../questions/finished-line-wrap-or-cut.md)
  The tie clause is now behind a tap, not lost; the question is whether the line itself
  should wrap, as the preparation line does.

## Noticed, not fixed

- `RollPhase` no longer reads its `bouts` prop, but `ProposeDuelPanel.svelte` still passes
  it. Left in place to keep this change inside `RollPhase.svelte`; a small follow-up can
  drop both.
