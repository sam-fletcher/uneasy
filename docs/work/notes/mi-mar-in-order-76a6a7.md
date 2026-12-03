# Make Introductions: the mar runs in order, fates first

## What changed and why
The owner's rule "the game waits on one step at a time" (RULINGS, Plans in general) had a sixth
break: on a Make Introductions mar the preparer settled each newcomer's fate while a recipient or
author wrote another newcomer's marginalia, so Waiting On named two players for different asks.
Now the preparer (or the Make Demands stand-in) settles **every** fate first; only then are the
recipients and the authors of "not who you thought" newcomers owed their writing.

- **Server** (`handler/plan_make_introductions.go`):
  - `miMarginaliaInTx` refuses with a 409 ("wait until every newcomer's fate is settled…, N of M
    settled") until `len(MarOutcomes) == PeerCount`. It decides on the row `LockPlanForUpdate`
    returned, inside the same transaction shape #237 landed, and `introductions-mar` takes the same
    lock, so a last fate and an early write can't both pass: the write either sees an unsettled fate
    and is refused whole, or waits on the lock and sees them all settled. Nothing new to broadcast: a
    refusal changes nothing.
  - `ResolvingWaitees` names the actor alone while they owe anything (kind `plan_resolving`), then
    the authors alone (kind `await_introductions_marginalia`), then the preparer to complete.
    Before, the two were unioned under the marginalia kind.
- **Panel** (`introductions/MarFates.svelte`): draws the fate form or the marginalia form, never
  both. The recap of the fates ("Lady Vane — Another retinue (awaiting marginalia)") and the
  actor's "Every newcomer is settled…" line are gone (RULINGS: each fate is logged as settled; the
  line spoke to a seat that, under Round 16, only ever sees a copy then). `marOutcomeLabel`,
  `settledDrafts` and `allPeersDone` went with them.
- **Heading** (`stepLabels/make_introductions.ts`): "settle each newcomer" while a fate is owed,
  then "describe a newcomer". The two-ask "the newcomers" is deleted, as no other heading has one.

## How it was verified
Against this branch's code, in a private database (never `uneasy_test`):
- `make check-fast` passes.
- `make test-integration` (whole suite) passes; see the PR for the result line.
- New tests, each red with the refusal turned off (the first two) or against the old Waiting On:
  `TestMakeIntroductions_Mar_WritingWaitsForEveryFate` (recipient, author, bystander and preparer are
  all refused during the fates, no peer left behind, then both write after the last fate),
  `…_ParkedWithEarlyWriting_KeepsItAndGatesTheRest` (the deploy case), `TestWaitingOn_MakeIntroductions_Mar_OneStepAtATime`,
  and the two race tests `…_LastFateWhileAnAuthorWrites_NeverBothOnAnUnsettledFate` / `…_BrokenJourneyLast…`.
  Those two fire the write and the last fate together (6 rounds each): the fate always lands and the
  write is refused whole (4 of 6 rounds in my run) or lands after it. They pass with or without the
  refusal, as both orders were legal before; the deterministic test is what bites. Run with the
  refusal removed: `WritingWaitsForEveryFate` and `ParkedWithEarlyWriting` fail.
- Frontend: `MakeIntroductionsPanel.test.ts` (fates step, writing step, watcher's copy of each, the
  recipient and the "not who you thought" author), `stepLabels.test.ts`, `waitingOn.test.ts`; two
  recap tests in `planPanelsB.test.ts` removed with the recap.
- e2e: `make_introductions.spec.ts`, all 8, against this branch's server on a private database. Two
  specs rewritten for the new order (they asserted "the newcomers" and the recap).
- 375px screenshots (dev-seeded 4-player game, two newcomers, one "another retinue", one "not who
  you thought"): the settler, the recipient, the author and a bystander during the fates, and again
  during the writing (the preparer and the bystander see a grey copy of the first writer's screen,
  in that writer's words). All eight were opened and read.

Not run: nothing against a Make Demands stand-in in a browser (the integration test for it,
`PerformStepsWinnerIsNamed`, still passes; a stand-in is the same actor in `ResolvingWaitees`), and
4+ players only in the dev game above.

## Behaviour changes to look at before merging
- **A game parked mid-mar on the old code.** Writing already saved stays: its Done flag, arrival and
  the peer are untouched (the new refusal only blocks *new* writes). I chose that the *remaining*
  writes wait for the fates, the same as a new game, rather than letting a parked game finish in the
  old order: one rule is simpler to reason about and nothing can wedge, since the fate in front is
  always the preparer's to take. On deploy such a game's Waiting On changes from "the preparer and
  the unwritten author" to "the preparer alone", and the author's form closes until the last fate.
  Covered by the parked test above.
- **A tab open on the old code** that tries to write early gets the 409; the panel shows the
  server's sentence in its error line ("wait until every newcomer's fate is settled before writing a
  marginalia (1 of 2 settled)"), which is readable as it stands.
- The row-state kind while a fate is owed is `plan_resolving` where it was `await_introductions_marginalia`
  whenever an author was also owed. No migration, no new field; an old tab reads either kind.

## Open questions for the owner
- [make-introductions-fates-recap](../questions/make-introductions-fates-recap.md): I removed the running list of fates given so far, not only a closing summary. Keep it during the fates step, or not?

## Noticed, not fixed
- The race tests can't tell a write that landed after the fate from one that landed before it
  (nothing in the response records the order). A stricter check would need the lock order exposed,
  e.g. a test hook between the two reads; not worth it for this.
- While running the suite, an early `make test-integration` of mine hit the dev database `uneasy`
  because my shell variable was empty; only `ops`'s heartbeat test ran (it resets one
  `ops_backup_status` row) before I noticed. Games and players were untouched. The Makefile target
  accepts an empty `TEST_DATABASE_URL` override silently; a guard that refuses a URL without a
  database name, or one not ending `_test`/a branch name, would stop that.
