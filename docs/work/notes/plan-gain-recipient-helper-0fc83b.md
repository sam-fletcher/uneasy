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
- **Lines whose wording it corrects** (each shown at 375px before and after in the PR; five, all
  said to a stand-in or about a keep-assets winner):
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
     ("for you" only when they are the stand-in).
  5. Liaise, Things We Share: the hint "it transfers to *you*" is now "it transfers to <name>"
     whenever the preparer's seat takes the gift and a keep-assets winner is not the one reading
     (`applyTakeGift`). `liaiseSeats` returns `giftRecipientID` for it.
- **Fixture and tests.** `plans/standInFixture.ts` seats a preparer, a stand-in, a keeper and a
  bystander and builds the made demand; `plans/standInLines.test.ts` renders each line above from
  every seat, with and without the demand, for Exchange Courtiers, Propose Decree, Spread
  Propaganda, Host Festivity, Liaise and the overlay, plus unit tests of `planActors`.
- **House rule.** `work-session` "Who acts and who receives" now names `planActors` and the
  fixture.

## How verified

Against this branch's code: `make check-fast` (svelte-check, Vitest 2667, Go vet/unit, hooks,
tracker). Each new test bites: I reverted each correction and the helper's two branches in turn
and watched `standInLines.test.ts` fail, then restored them. Playwright against a private server
on :8161 (private database): `exchange_courtiers`, `propose_decree`, `clandestinely_liaise`,
`host_festivity`, `make_demands`, `chronicle_histories`, `seek_answers`, `spread_rumors`,
`spread_propaganda`. Screenshots at 375px come from a throwaway spec driving real games on a
server built from the base commit and one built from this branch.

Not run: `make test-integration` (no Go code changed).

## Behaviour changes to look at before merging

The five lines above, for a table whose demand split the two redirects. Nothing else reads
differently: the overlay banner and the Liaise and Host Festivity gating now come from the
plans list on first render instead of from a value the overlay copied up a frame later, which
removes one frame in which a stand-in saw the preparer's view.

## Open questions for the owner

None. (The decision to stop at what a draft can reach is below.)

## Noticed, not fixed

- **`plans/duel/RollPhase.svelte`** (another session's file) takes `winnerID` as
  `plan.preparer_id` on a make: the duel's recipient and its chooser. With a keep-assets winner
  the server (`plan_propose_duel.go`) gives the take to `AssetRecipientForPlan`, and a
  perform-steps winner chooses the stakes, so "X takes N stakes" and `amWinner` there should come
  from `planActors`. Left alone on purpose.
- **Spread Rumors' take is the one gain that does not use `AssetRecipientForPlan` for a
  stand-in.** `plan_spread_rumors_routes.go` sends the assets to `RequestedBy`, redirecting only
  when that is the preparer, so a perform-steps stand-in who asks takes them for themself and a
  keep-assets winner never gets them. The copy ("X wants to take these assets from you") agrees
  with the server, so I left both. Worth an owner look against "a stand-in replaces the preparer
  one-to-one" and keep-assets "the winner receives what the preparer would gain".
- **Spread Rumors copy:** in `rumors/AfterChoices.svelte` (lines 205 and 214) two template strings read `$<PlayerName … />` inside a JS string, so a stand-in sees the literal
  text instead of a name. Not a recipient or decider line, so left.
- **The draft is between two players only** (the demander and the target's preparer), so a table
  cannot reach a third-party keeper; the fixture's default seats one anyway so every line names
  exactly one of them, and its comment says which splits are reachable.
- `controlLeverageWinnerID` is still a bindable on the overlay and nothing binds it.
