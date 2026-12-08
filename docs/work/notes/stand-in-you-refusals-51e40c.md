# Server refusals that say "your" to a stand-in

Picks up `next/stand-in-you-server-refusals.md` (from the 2026-12-08 "you" audit, `notes/dazzling-proskuriakova-fdc894.md`).

## What changed and why

A Make Demands perform-steps winner (the stand-in) sends a request that a handler refuses. The refusal said "your" about the preparer's or host's thing, so the stand-in read it as their own. Ten refusal strings now name no one, or name the preparer or host:

| Handler | Was | Now |
|---|---|---|
| Spread Propaganda give-peer (`plan_spread_propaganda.go`) | peer must be one of your own assets | peer must be one of the preparer's assets |
| Spread Propaganda break-self (`plan_spread_propaganda.go`) | you must break one of your own assets | the asset must be one of the preparer's assets |
| Exchange Courtiers margin (`plan_exchange_courtiers.go`) | option %q is beyond your margin of %d | option %q is beyond the roll's margin of %d |
| Host Festivity take centre peer (`plan_host_festivity_options.go`) | asset is not in available to take into your retinue | asset is not available to take into a retinue |
| Host Festivity claim draft (`plan_host_festivity_options.go`) | that peer is no longer available to take into your retinue | that peer is no longer available to take into a retinue |
| Host Festivity disagreement, foreign peer (`plan_host_festivity_options.go`) | you can only have a disagreement with one of your own peers | a disagreement must be with one of the marred player's own peers |
| Host Festivity disagreement, main character (`plan_host_festivity_options.go`) | your main character can't have a disagreement with themselves | a main character can't have a disagreement with themselves |
| Host Festivity break-self note (`plan_host_festivity_options.go`) | marginalia does not belong to your main character | marginalia does not belong to the main character |
| Host Festivity no extra makes (`plan_host_festivity_routes.go`) | you have no extra makes left to take | the host has no extra makes left to take |
| Things We Share target (`plan_clandestinely_liaise_helpers.go`) | Things We Share options target your partner's assets | Things We Share options target the other player's assets |

The Things We Share text was first written as "the preparer's partner". That is wrong when the partner fills their own seat: the other player for that seat is then the preparer (`clShareChoiceInTx` derives the partner from the seat it fills). It now says "the other player's assets", the same as the existing "must belong to the other player in the meeting" message. A test from the partner's seat covers this.

The Exchange Courtiers margin says "the roll's margin" rather than "the preparer's", since the preparer is the usual reader.

Keep-the-verbs check: every format verb and argument is unchanged and in order (only the words around them moved).

**Host Festivity: one wording for guest and stand-in.** The item said the disagreement and break-self strings were host-only. They are not. A guest who rolls a mar picks from the same mar options (`game/festivity.go` `IsValidFestivityMarOption` includes disagreement and break-self), and a guest's own mar runs through the same appliers. So a guest reads these strings too, and "your" was right for them. Each of those strings now names no one and holds for both readers. No branch on the caller. The festivity appliers are shared, so one wording covers the guest's own make or mar and the host's stand-in.

**Seek Answers `CanComplete` is not changed (false).** Its text ("you must break %d more of your own resources…") is read only by the preparer. `CompletePlan` runs `requirePlanPreparerOrStandIn` with `model.PlanChronicleHistories` only, and every other plan goes through `requirePlanPreparerOrStandIn`'s general branch in `handler/plan_access.go:110`, which refuses anyone but the preparer with "only the plan's preparer can resolve it". The `CanComplete` error is also produced inside the resolution flow, where a not-ready result is ignored (`plan_resolution.go:593`) rather than shown. A stand-in calling `/complete` gets the 403 before `CanComplete` runs. Confirmed by a run: the stand-in got `403 only the plan's preparer can resolve it`.

**Spread Rumors `:1058` already names the preparer.** Its text is "secret asset must be your own asset in this game" on the caller's branch and "secret asset must be one of the preparer's assets" on the stand-in branch (`if shelterOwner != callerID`). That is the existing pattern, so it stays as is.

## How it was verified

Against this worktree's code, on the private database `uneasy_claude_stand_in_you_refusals_51e40c` (kept for the review, in case the PR comes back):

- `make check-fast`: passed. Vitest 189 files / 3947 tests, lint, zizmor, actionlint, hook tests, tracker check.
- `make test-integration` (the full suite): passed on the final code, every package `ok`, including `uneasy/handler`.
- New tests: `handler/plan_standin_refusals_integration_test.go`, one test per message the stand-in can reach (10 tests). Each drives the real route as the Make Demands perform-steps winner, with `demanderWins` / `seedMadeDemand` in place. Each asserts status and the exact error text.
- **Each new test bites:** with the five handler files reverted to `main`'s text, all 10 new tests fail, each showing the old string as the actual value (for example `you have no extra makes left to take`, `option "conspiracy" is beyond your margin of 0`). With the rewording in place, all 10 pass.
- Old-string pins: grep across Go, TS and the e2e specs found none. The `… into your retinue` hits in `frontend/` are a placeholder and a prep label, not refusal text.
- Not run: `make test-e2e`, 375px screenshots. This change is server text only, and the screen copy is the sibling session's (`frontend/` is not touched here).

## Behaviour changes to look at before merging

- Refusal text only. Status codes, guards and routes are unchanged.
- The stand-in's refusals now name the preparer or host, or say nothing about whose thing it is. A guest's refusal on a disagreement or break-self now also reads the plain wording (it was "your" and was right for them).
- The "stand-in" wording on the Host Festivity strings is now shared between a guest's own mar and the host's stand-in. Reviewers may want to read those six strings in context.

## Open questions for the owner

None. The one change from the item (festivity strings shared with guests) is above; it follows the item's own rule ("one wording that names no one… Don't branch on the caller").

## Noticed, not fixed

- `plan_make_war_join.go:513` and `plan_make_war_payments.go:456` say "you can only leverage your own assets", the same as the leverage guard the item left out (`rolls_leverage.go:372`). Left as is, per the item.
- `plan_spread_rumors_routes.go:205` "secret asset must be one of your own intact assets" is reached only at preparation (`plans.go:701` calls `stashSecretRumor` from the prep path), so the reader is the preparer and "your" is right. Not changed.
- `plan_clandestinely_liaise.go:135,140` "your own" / "your partner's" are preparation-time labels (`ValidatePreparation`), read by the preparer. Not changed.
- `plan_host_festivity.go:606` "could not inspect your main character" is on the guest's break-self path only. Not changed.
- `turn.go:426` "you can only refresh your own assets" is outside this item's list and was not traced. Worth a look in a later pass.
