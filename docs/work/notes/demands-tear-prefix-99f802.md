# demands-tear-prefix-99f802 — hand-over note

Branch `claude/demands-tear-prefix-99f802`. Builds the item `make-demands-tear-dot-and-result-prefixes`
(deleted in this PR). Three server changes; nothing on screen changes except log wording and which player
gets a blue dot. The owner's rulings of 2026-12-06 that it implements are in the item (private rulings file
referenced there).

## What changed and why

**1. Liaise's "break your peer" dot** (`handler/plan_clandestinely_liaise_share.go`, `applyBreakPeer`).
It broke with `ownBreak(choice.PlayerID)`, so when a Make Demands stand-in filled the preparer's seat the
tear's news skipped the preparer and reached the stand-in who chose it. It now builds
`breaker{Player: choice.PlayerID, ChosenBy: winner}` when `demandedSeat` returns a winner for that seat, and
`ownBreak` otherwise. The same breaker is used for `breakAssetWrites`, `announceBreak` and the log line (via
`breakerActor`). `torn_by` and the secrets already named the seat (the preparer) and still do. `breakerFor` is not
used: it keys on who clicked, and this runs at resolution from stored choices.

**2. Chronicle Histories' success line** (`handler/plan_chronicle_histories.go`, `chLogSuccess`). With a
perform-steps winner it reads "Chronicle Histories succeeded — at bob's demand, alice shapes the scene from
history." (`demandClause` through `demandedSeat` on the preparer). With no winner the line is unchanged.
`chLogMar` is untouched.

**3. Propose Decree's make line** (`handler/plan_propose_decree.go`, `pdEnactLaw`). The post keeps one body
and the enactment half is unchanged. The resource half reads "At bob's demand, alice created a new resource, R,
with marginalia: M." when there is a winner (`demandActor` on the preparer's seat), and keeps "A new resource, R,
was created, with marginalia: M." otherwise. The mar line is untouched.

## How it was verified

Against this branch's code:

- `make check-fast`: passes.
- New integration tests, each run on `main`'s code first and shown failing, then on this branch and passing:
  - `TestStandInSecrets_Liaise_BreakPeerFromThePreparersSeat` (third-party stand-in, partner's peer, secret by
    the partner): failed before (stand-in got `note_torn`, preparer did not, preparer had no `note_torn` dot);
    passes now. Also checks `torn_by` is the preparer, the preparer reads the secret and the stand-in does not,
    the partner (peer owner) gets `note_torn`, and the log line reads "At bob's demand, alice broke their partner's peer".
  - `TestStandInSecrets_Liaise_DemanderPartnerBreaksPreparersSeatOnTheirPeer` (demander is the partner, breaks
    their own peer from the preparer's seat): failed before (no dot for the preparer; demander got `note_torn`);
    passes now.
  - `TestStandInSecrets_Liaise_DemanderPartnerBreaksFromTheirOwnSeat` (their own seat break): passes before and
    after. It is a regression guard for the carve-out (no dot for the chooser).
  - `TestDemandLog_Chronicle_SuccessLine` (with and without a winner): failed before (no prefix); passes now.
  - `TestDemandLog_ProposeDecree_ResourceLine` (with and without a winner; the enactment half stays plain and
    comes first): failed before (no prefix); passes now.
- Related suites run on the branch: `TestStandInSecrets_`, `TestDemandLog_`, `TestLiaise_` all pass.
- Full `make test-integration` on the private database `uneasy_claude_demands_tear_prefix_99f802`: every package
  passes (`handler` 111.7s).
- e2e: `frontend/tests/e2e/propose_decree.spec.ts` against this worktree's own server (port 8192, private database
  `uneasy_claude_demands_tear_prefix_99f802_e2e`): 9 of 9 pass.
- Not run: no other e2e spec (the item says none asserts these lines). No UI check, since only log wording and
  dots change; the owner's screens are unchanged.

## Behaviour changes to look at before merging

- A Liaise break a stand-in drives in the preparer's seat: the preparer gets the blue dot for the tear, and the
  stand-in no longer does. The partner (peer owner) is told as before.
- Log wording: the Chronicle success line and the Propose Decree resource line gain "at/At bob's demand, " when a
  perform-steps winner exists.
- A game parked mid-plan picks up the new wording and the corrected dot at its next resolution; past posts and
  past news rows stay as they were. No migration, no API or WebSocket shape change.

## Open questions for the owner

None.

## Noticed, not fixed

- None outside scope.
