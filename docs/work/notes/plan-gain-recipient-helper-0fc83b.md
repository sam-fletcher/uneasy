# One helper for who receives a plan's gains and who makes its choices

## What changed and why

Five PRs in November (#107, #111, #114, #115, #118) wrote copy that forgot a Make Demands
winner, and #118 repeated a flaw #114 had just fixed a few lines away, because each panel worked
the recipient out for itself. Now one function does:

- **`planActors(plan, plans)`** in `plans/shared.ts` returns `{ deciderID, recipientID }`.
  `deciderID` is the perform-steps winner of a made demand against the plan, else the preparer
  (mirrors `actsForPreparer`); `recipientID` is the keep-assets winner, else the preparer (mirrors
  `AssetRecipientForPlan`). `resolutionActorID` is now a one-line wrapper, so its thirteen call
  sites already used it.
- **Where it is used.** Exchange Courtiers (`peerGoesTo`, which was its own copy of the
  recipient), the demand overlay's banner (it read `winners.perform_steps` / `winners.keep_assets`
  itself), the Liaise seats (`liaiseSeats`, which took the stand-in from the overlay's bindable),
  Host Festivity (`amStepActor`, the same bindable), and Propose Decree (new).
- **The bindable is gone.** The overlay exported `performStepsWinnerID` through `bind:`, copied
  out by an `$effect`, so it was `null` on first render and a second source of "who decides". Nine
  panels bound it; only Liaise and Host Festivity read it. Both read `planActors` now and the
  bindable and its eight dead bindings are deleted.
- **Lines whose wording it corrects** (the first four shown at 375px before and after in the PR;
  all said to a stand-in, or about a keep-assets winner, or the preparer's own roll or assets):
  1. Exchange Courtiers, roll open: "On a make: *the preparer* takes <peer>" now names the
     keep-assets winner.
  2. Exchange Courtiers, make picker: "*You* beat the difficulty" was said to a perform-steps
     stand-in (the choice actor); now "You" only to the preparer, the preparer's name to everyone
     else. This is the flaw #118 repeated.
  3. Exchange Courtiers, make picker: the Messy option said "The target will break one of *your*
     assets" to the stand-in, though they are the preparer's. A stand-in now reads the
     picker's own neutral wording ("the preparer's assets"), as a watcher does.
  4. Propose Decree, enactment: "Name the resource it creates *for you*" was said to the
     stand-in; the resource goes to the keep-assets winner (`pdCreateLawAsset`), so it names them
     ("for you" only when they are the stand-in). Its empty-field error said "your decree".
  5. Liaise, Things We Share: the hint under each option. "it transfers to *you*" was wrong from
     the preparer's seat when a keep-assets winner receives the gift (`applyTakeGift`); "you'll
     learn its secrets" and "you bank a die" were said to a stand-in, but the server keys both on
     the seat (`choice.PlayerID`), so the preparer learns and banks. The hint is now
     `liaise/ShareHint.svelte`, fed by `liaiseSeats` (`activeShareSeat`, `giftRecipientID`).
  6. Seek Answers: the mar penalty step said "Describe a flaw in *your* own resource assets", "*you*
     must break N of *your*", "Break *your* resource" and "Could not flaw *your* resource" to the
     stand-in; the resources are the preparer's. "Pick options equal to *your* dice result" (make)
     likewise. `seek/PickOptions.svelte` already got the penalty lines right.
  7. Spread Rumors: "Pick options equal to *your* dice result" (make) to the stand-in; and the
     make's "Hide yourself as the source…" / "Reveal yourself…" options said "yourself" and "your
     assets" to a stand-in, who now reads the summaries a watcher does. A mar's actor is the
     target-asset owner, to whom they are their own.
- **Fixture and tests.** `plans/standInFixture.ts` seats a preparer, a stand-in, a keeper and a
  bystander and builds the made demand. `plans/standInLines.test.ts` has a block per plan that
  names a recipient or a decider: Exchange Courtiers, Propose Decree, Spread Propaganda, Host
  Festivity, Chronicle Histories, Make Introductions, Seek Answers, Spread Rumors, Liaise (`ThingsWeShare`
  itself with the option already picked, `ShareHint` for each seat, and the seats; the panel takes
  an `initialChoice` prop only so a test can set the pick a click would make) and the overlay's banner, plus unit tests of
  `planActors`. Some blocks pin a line from every seat (Exchange Courtiers, Spread Propaganda, the
  overlay); others only the stand-in, the preparer and one bystander. Not pinned by a test: Propose Decree's empty-field error and the Seek
  "Could not flaw the resource" error (both exist only after a click and a failed request);
  and Make Introductions' block pins who gets the form, not a line, because that panel
  names no "you" line to correct.
- **House rule.** `work-session` "Who acts and who receives" now names `planActors` and the
  fixture, scoped to naming the decider or the recipient (a line about whose roll or assets it is
  still reads `preparer_id`).

## How verified

Against this branch's code: `make check-fast` (svelte-check, Vitest 2690, Go vet/unit, hooks,
tracker). Each correction and each branch of the helper was reverted in turn and `standInLines.test.ts`
failed, then restored (the exceptions are the two error strings above). Playwright against a private server
on :8161 (private database): `exchange_courtiers`, `propose_decree`, `clandestinely_liaise`,
`host_festivity`, `make_demands`, `chronicle_histories`, `seek_answers`, `spread_rumors`,
`spread_propaganda`. Screenshots at 375px come from a throwaway spec driving real games on a
server built from the base commit and one built from this branch.

Not run: `make test-integration` (no Go code changed).

## Behaviour changes to look at before merging

The lines above, for a table whose demand split the two redirects. Nothing else reads
differently: the overlay banner and the Liaise and Host Festivity gating now come from the
plans list on first render instead of from a value the overlay copied up a frame later, which
removes one frame in which a stand-in saw the preparer's view.

## Open questions for the owner

None. (The decision to stop at what a draft can reach is below.)

## Noticed, not fixed

Filed as items in `docs/work/next/` (the coordinator asked for one each):

- `duel-roll-phase-stand-in`: `duel/RollPhase.svelte` takes `winnerID` as the preparer on a make,
  so a stand-in can't claim and a keep-assets winner isn't named. Another session's file.
- `spread-rumors-take-stand-in`: the server sends a stand-in's take to the stand-in, and a
  keep-assets winner never gets the assets. The rulings already decide it, so it is a bug.
- `rumors-after-choices-literal-dollar`: two strings render `$<PlayerName …/>` literally.

Also:

- **The draft is between two players only** (the demander and the target's preparer), so a table
  cannot reach a third-party keeper; the fixture's default seats one anyway so every line names
  exactly one of them, and its comment says which splits are reachable.
- `controlLeverageWinnerID` is still a bindable on the overlay and nothing binds it.
- Seek's `AskQuestion` and `DeclareTruth` say "your question" and "the truth you declare" to a
  stand-in. I left them: the stand-in writes them and they are posted in the stand-in's name.
