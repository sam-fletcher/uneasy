---
title: "Make Demands: Liaise's \"break your peer\" dot, and the prefix on two result lines"
order: 306
---

The owner answered the two questions PRs #337 and #342 left open (2026-12-06, private
rulings and decisions files). What #337 built stands: a break a Make Demands perform-steps
winner (the stand-in) picks is stored as the preparer's, because in the story the
preparer's character breaks it under the demander's pressure. Its secrets go to the
preparer. The "Yours" mark a stand-in sees on a Liaise or Spread Rumors secret they wrote
also stays: it means "you wrote it". Don't change either. The rule behind the blue dot is now **you never get a dot for a change you
chose**, so the tear is news to the preparer and not to the stand-in who chose it.

Three small server changes follow. Nothing on screen changes except log wording.

## 1. Liaise's Things We Share "break your peer" skips the wrong player's dot

`applyBreakPeer` (`handler/plan_clandestinely_liaise_share.go:157`) breaks with
`ownBreak(choice.PlayerID)` (lines 189 and 194). `choice.PlayerID` is the **seat**. When a
stand-in picks for the preparer's seat, the seat is the preparer, so the tear's news skips
the preparer (who didn't choose it) and reaches the stand-in (who did). It should be the
reverse, as on every other stand-in break.

- Build the breaker as `breaker{Player: choice.PlayerID, ChosenBy: winner}` when
  `demandedSeat(ctx, q, plan, choice.PlayerID)` (`handler/demand_log.go:43`) returns a
  winner, and `ownBreak(choice.PlayerID)` otherwise. `demandedSeat` already returns 0 for any
  seat but the preparer's, so a demander who is also the partner breaking from their own
  seat stays their own break. Don't use `breakerFor` here: it keys on who clicked, and this
  runs at resolution, from stored choices.
- The secrets and `torn_by` already name the seat (the preparer). Keep that.
- The log line (line 196) can use `breakerActor` on the same breaker; it must still read
  "At bob's demand, alice broke their partner's peer …".
- **Done when** an integration test, in the style of
  `handler/plan_make_demands_standin_secrets_integration_test.go` (`demanderWins` there,
  `unseenKinds` in `handler/asset_news_integration_test.go`), shows, with a third-party
  demander: the preparer has `note_torn` on the partner's peer and the stand-in doesn't; the
  partner (the peer's owner) has it too; `torn_by` is the preparer. Give the peer a secret, and
  show the preparer gets `secret_learned` and the stand-in doesn't. Show it failing before
  the fix.
- Two more cases, for a demander who is also the partner:
  - Breaking from the partner's own seat: their own break, no dot for them.
  - Breaking from the preparer's seat, so they break their own peer on the preparer's
    behalf: `torn_by` is the preparer, the preparer gets the dot, and the demander (the
    peer's owner) gets none, because they chose it.

## 2. Chronicle Histories' success line takes the prefix

`chLogSuccess` (`handler/plan_chronicle_histories.go:248`) writes "Chronicle Histories
succeeded — alice shapes the scene from history." With a perform-steps winner it should read
"Chronicle Histories succeeded — at bob's demand, alice shapes the scene from history."
The winner is known once the dice land and takes every step after, so the line describes
their choice. Use `demandClause` (lower case, mid-sentence) through `demandedSeat` on
`plan.PreparerID`; with no winner, the line is unchanged. `chLogMar` stays as it is.

## 3. Propose Decree's make line splits in two

`pdEnactLaw` (`handler/plan_propose_decree.go:327`; the line's `Sprintf` is at 392) writes one line on a make: "The decree
was enacted, signed by S: … / A new resource, R, was created, with marginalia: M." The
stand-in calls enact-law (`requireResolutionActor`,
`handler/plan_propose_decree_routes.go:864`) and writes the resource's name and note.

- The enactment half stays plain: signing is the signatory's own act, and the signatory may
  be a third party.
- The resource half reads "At bob's demand, alice created a new resource, R, with marginalia:
  M." when there is a winner (`demandActor(ctx, q, plan, plan.PreparerID)`), and keeps
  today's wording otherwise.
- Keep both halves in the same post, or split them into two posts, whichever is simpler.
  Today it's one body with a blank line between the halves. Either way the enactment half
  comes first: `frontend/tests/e2e/propose_decree.spec.ts` (around lines 352 and 520) asserts
  "The decree was enacted, signed by …" and then the resource's name and note, in order,
  through `expectLog` (`frontend/tests/e2e/helpers/propose_decree.ts`). Neither test has a
  winner, so its wording doesn't change.
- The mar line ("The amended decree was enacted, signed by …", line 401) stays plain: the
  council's amendments made it.

## Tests and checks

- Extend `handler/plan_make_demands_log_integration_test.go` for 2 and 3, with and without a
  winner. Show each failing before the change.
- Mark glyphs never appear in a Go string literal
  (`TestNoMarkCharactersInGoStringLiterals`); use `assetMark` and the name helpers.
- `make check-fast` and `make test-integration` (on a private database, per
  `test-worktree`). Run `propose_decree.spec.ts` against the worktree (`test-worktree`); no
  other e2e spec asserts these lines.
- No migration, no API or WebSocket shape change. A game parked mid-plan picks up the new
  wording and the corrected dot at its next resolution; past posts and past news rows stay as
  they were.
