---
title: "Make Demands: the demander reads the secrets their choices make, not the ones their steps uncover"
order: 300
---

The owner ruled on 2026-12-06 (private principle 9, "What the demander knows") on what a
Make Demands perform-steps winner (the code's "stand-in") can read. In the story, the
preparer's character is the one who breaks or looks, so:

- **A secret the demander's own choice puts on the preparer's asset:** both of them
  can read it.
- **A secret uncovered by a step the demander directs:** it goes to the preparer, not
  to the demander.
- **A tear:** the demander made that choice, so it isn't news to them.
- **Anything the demander sees through a seat of their own** (for example as Liaise's
  partner) is unaffected.

## 1. Liaise's Secrets We Keep: store it the way Spread Rumors' hide-source does

When a stand-in writes the preparer's secret, store the stand-in as its author and
grant the preparer visibility with `AddSecretVisibility`. That is what hide-source
already does (`srStoreSourceSecret` in `plan_spread_rumors_routes.go`). The query
records a `secret_learned` row for every grantee except the author, so both players
can read the secret and only the preparer gets the blue dot.

Today `clKeepSecretInTx` (`plan_clandestinely_liaise_phases.go`, `createSecret(...,
seat, ...)`) makes the preparer's seat the author. So the stand-in can't read back what
they typed, and the preparer gets no dot. This replaces PR #328, which added the dot to
that old shape, and is to be closed unmerged. A player writing their own secret is unchanged.

**Keep the log line as it is.** The `secret.written` announcement (around line 288)
names `res.seat`. If it now named the author, it would read "bob wrote a secret on …",
naming only the stand-in, which the log ruling rejects. Rewording it to "At bob's
demand, …" is the log item's job (`make-demands-log-at-whose-demand.md`).

## 2. Breaks and reveals the stand-in performs

The shared break helpers (`breakAsset`, `breakAssetWrites` and `announceBreak` in
`asset_effects.go`; `breakMarginalia` wraps `breakAsset`) take one `tornBy` id and use
it for several jobs:

- the marginalia's stored `torn_by`
- who the tear's news skips
- who is granted the asset's secrets
- in `announceBreak`, the grant event and the destruction post's severity

Chronicle calls `breakAssetWrites` and `announceBreak` on their own.

**Ruled: the secrets grant goes to the preparer.**

**Not ruled; the coordinator's proposal.** `torn_by` goes to the preparer too, as part
of the record that stays the preparer's. The tear's news skips the stand-in
(`performStepsWinner(plan)`), because they chose it. The preparer didn't choose it, so
for them it is news.

`asset_news.go`'s rule ("whose change, never who clicked"; for a tear, the actor is
`torn_by`) would then need a stand-in exception, as it already has for assets a
stand-in writes. If that can't be done cleanly, the fallback is to move only the
grant and leave `torn_by` and the news as they are. Say in the PR which one you built.

Give the helpers separate parameters, or an options struct, so no caller has to pick
one id for several jobs. Callers with no stand-in pass the same id and behave exactly
as now.

Every step a stand-in can reach that breaks or reveals and today grants the caller:

| Plan | Step | Where | Guard |
|---|---|---|---|
| Spread Propaganda | break yourself | `breakAsset(..., player.ID)` in `plan_spread_propaganda.go` | `requireResolutionActor` |
| Spread Rumors | break the target asset (make) | `breakAsset(..., player.ID)` in `plan_spread_rumors_routes.go` | `srAuthorizeActor` → `actsForPreparer` |
| Seek Answers | break a resource | `breakAsset(..., player.ID)` in `plan_seek_answers_routes.go` | resolution actor |
| Seek Answers | show me the underside | `GrantSecretVisibilityForAsset` with `player.ID`, same file | resolution actor |
| Exchange Courtiers | riposte: break the peer first | `breakMarginalia(..., player.ID)` in `plan_exchange_courtiers.go` | `requireResolutionActor` |
| Chronicle Histories | make: break an invoked artifact | `chApplyMarEffect(..., player.ID, ...)` → `breakAssetWrites`, from the make-step handler | resolution actor |

Leave these alone; they're already right or out of scope:

- **Chronicle's mar.** Every player picks in their own role.
- **Liaise's look and break.** They already use `choice.PlayerID`, which is the seat.
- **Host Festivity's host breaks.** They already act as `plan.PreparerID`.
- **Make Introductions' broken journey.** A new peer has no secrets.
- **Takes.** They go through `AssetRecipientForPlan`, or to a duel's winner.

Re-grep `breakAsset(`, `breakMarginalia(`, `breakAssetWrites(`,
`GrantSecretVisibilityForAsset(` and `AddSecretVisibility(` before starting, in case
one has been added since.

**The Seek Answers reveal picker needs no change.** For anyone but the preparer it
lists every asset that has secrets (`frontend/src/lib/components/plans/seek/shared.ts`,
`revealableAssets`). So it doesn't filter by what the stand-in already knows. Check
this still holds.

## Done when

- **An integration test for each row above and for Liaise, driven as a stand-in.** It
  checks three things:
  - who can read the secret: the preparer and not the stand-in for each break or
    reveal; both for the Liaise secret
  - the stored `torn_by`: the preparer
  - who gets unseen-news rows: the preparer for the tear and for each secret learned;
    the stand-in gets none

  Seed the secret as written by a third player, because a secret the preparer wrote
  never makes news for them.
- **Each of those tests fails before the fix.**
- **A Liaise test where the demander is also the partner.** Their own seat still writes
  and reads its own secret, and the preparer's seat follows the rule above.
- **Without a demand, nothing changes.** The existing tests for breaks, hide-source and
  Liaise pass unchanged.
