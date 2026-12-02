# Host Festivity with no main character: grey out break-yourself, refuse a duel nobody can stake

Branch `claude/festivity-no-mc-8443ca`. Item: `next/festivity-no-main-character-fallbacks.md` (deleted in this PR).

## What changed and why

The owner's ruling (2026-12-01): a player who loses their last peer mid-plan stays without a main
character until the plan ends. Two things broke in a festivity from that state:

- **Break yourself** errored: a guest's pick got a 400, the host's pick for an insisted mar a 500, because
  the main character lookup returned a plain error for "no main character".
- **A duel against, or from, a guest with nothing to stake** stalled for good. Propose Duel's stake step
  needs at least one asset (`pduelSelectStakesHandler`, `handler/plan_propose_duel_setup.go`), and a duel
  needs both duellists to stake, so a stakeless side can never answer or start one.

The server now decides both, and says why:

- `game/festivity.go`: `FestivityResolutionData.Availability`, a per-player map of `{unavailable, reason}`
  for three questions: may this player break themselves, may they call a duel (as challenger), may they be
  challenged (as target). Every roster player has an entry.
- `handler/plan_host_festivity_availability.go` (new): the rules and the reasons.
  - `hfMainCharacterIn` is the one main-character rule; `hfFindMainCharacter` uses it. A player with no
    main character gets "No main character to break"; an unbreakable one "No marginalia left to tear on
    the main character" (unreachable in a live game, since the last tear destroys the character).
  - `hfStakeRefusalFrom` mirrors the stake step's rule (owned by the player, in this game, not destroyed).
    The challenger and the target each get their own reason.
  - `hfComputeAvailability` loads each player's assets once and reads all three answers from that list.
  - `saveFestivity(ctx, q, plan, state)` is the one way a festivity is saved. It recomputes the answers from
    the assets as they stand, using the plan the caller already holds, then saves. All eleven festivity save
    sites go through it. The duel's own state still uses `saveResolutionData`.
  - **A nested duel's resolution refreshes its festivity** (`hfFestivityAfterDuel`, called from
    `announcePlanResolved`). A festivity sits paused on its duel, so the duel's end is what changes the
    board under it. The refresh clears the pending duel, recomputes the answers, saves the festivity, and
    sends the table `festivity.updated` and the row state. If the refresh fails, it is logged, not returned:
    `announcePlanResolved` has no error return and several callers. The route-level 409 still refuses a
    stale tap.
- Every route re-checks the same rule before it spends or applies anything, and answers **409 with the
  same reason**: guest-choice (break yourself), resolve-host-mar (break yourself), host-choice and
  challenge-duel (the challenge, checked before the make is spent). A stale tap gets a reason, not a
  stalled duel.
- **The reasons name no one**: "No main character to break", "Nothing to stake, so no duel can be
  called", "Nothing to stake, so no duel can be taken up". One line then serves the host, a Make Demands
  stand-in and a watcher's copy, with no "you" about the preparer. The alternative, a host and stand-in
  form, needs the server to know who is viewing, which the shared state can't say. **Not ruled on by the
  owner:** this is my call; a host/stand-in form would be the other way to fix it.
- The host's insisted break no longer **passes** when the main character can't take it. A pass would let
  the host skip a mar a guest insisted on. The host picks another mar. The "unreachable" comment about
  `hfHostCanBreakSelf` was wrong, so that helper is deleted with its comment.
- Client: the answers are drawn, never worked out. `refusalOf` (`festivity/options.ts`) reads the answer for
  the player the screen is drawn as, so a watcher's copy shows the acting player's reason. The guest's and
  host's make/mar chips take `.unavailable` (STYLE_GUIDE recipe) with `disabled`, and the reason shows beside
  them; challenge targets use `PlayerChips`'s `isDisabled` with the reason under the row. `HostChoosing` and
  `SocializingTurn` clear a selection the server now refuses, as `HostPendingMar` does. The host's mar card's
  own `canBreak` and its "Pass the break" button are removed.

**Shared-file touches:** `handler/plan_resolution.go` (`announcePlanResolved`) calls the nested-duel refresh,
and `handler/plan_contract.go` loses the earlier save hook. The forbidden files (`assets.go`,
`assets_main_character.go`, `plan_make_war_costs.go`) are untouched.

## How it was verified

Against this worktree's code, on a private database (`uneasy_claude_festivity_*`; kept for the owner):

- `make check-fast`: passes (gofmt/vet/golangci-lint with no `nolint` added, Go unit, svelte-check 0
  errors, Vitest, tracker check).
- `make test-integration` on a private database: passes in full.
- Integration tests, `handler/plan_host_festivity_availability_integration_test.go`:
  - `EverySaveCarriesAnswers`, `GuestWithoutMainCharacterRefusedWith409`,
    `HostWithoutMainCharacterRefusedWith409`, `ChallengeTargetWithNothingToStake` (the stale-tap case: the
    target loses their last asset while the picker is open), `GuestChallengerWithNothingToStake`.
  - `DuelStripsGuestAndTheStateShowsIt`: a nested duel resolves through `resolvePlan`, the stripped guest is
    refused in the festivity state as read, with no later save, and the host's next challenge against them
    is refused with the reason.
  - `HostChallengerWithNothingToStakeRefused`: the host owns nothing; the make is refused and spends nothing.
  - **Bite checks:** with `hfRefuseWith` a no-op, the four refusal tests fail; with `saveFestivity`'s
    availability disabled, `EverySaveCarriesAnswers` fails; with the nested-duel hook disabled,
    `DuelStripsGuestAndTheStateShowsIt` fails. All restored.
- Vitest: `festivity/availability.test.ts` (refusals, the guest picker's chip and reason),
  `festivity/hostRefusals.test.ts` (a refused duel target greyed with its reason; the stand-in reads the host's
  refusal with no "you"; `HostPendingMar` with a non-null `breakRefusal`), and `standInLines.test.ts` (the
  stand-in's host card).
- 375px, the same dev game for each pair, before = `origin/main`, after = this branch:
  - guest with no main character choosing a mar (actor), and the same guest's grey copy as a watcher;
  - host with an insisted mar and no main character, with the challenge picker open against a target who
    owns nothing;
  - **after a duel:** the host's challenge picker after a nested duel stripped the target. Before: the target
    is live with no reason. After: greyed, with "Nothing to stake, so no duel can be taken up".

**Not run:** no Playwright e2e; no desktop width; the stand-in's card was drawn in Vitest, not screenshotted.
The screenshots are dev games, not the owner's: the four views come from two games, because a mar can't be
forced at difficulty 1 and a make can't at dice 2.

## Behaviour changes to look at before merging

- Break yourself with no main character is refused with 409 (was 400/500). A host's insisted break with no
  main character is refused with 409 and is **never** passed. The pass path is gone: it could only fire on a
  main character with no note left, which a live game can't reach, since the last tear destroys it.
- Greyed options appear in the guest's and host's make/mar lists. A player with a main character keeps every
  option.
- The answers refresh on every festivity save and when a nested duel resolves. An asset lost **elsewhere**
  (a break in another plan, a Make Demands) shows its old answer until the festivity next saves. The server
  still refuses the pick with the reason, so the worst case is a 409 on a tap that looked live.
- The answers are added to the festivity state. An old tab with no answers greys nothing and still gets the
  server's 409.

## Merge danger

A festivity parked mid-event with a **challenge already stalled against a stakeless guest** stays stalled:
the duel was issued before this change, so the server has no reason to refuse it. Nothing here repairs it.
The owner or a data fix must settle it by hand. No data fix is written in this PR.

## Open questions for the owner

- The reasons name no one, so the stand-in reads them as the host's. Is that the wording the owner wants for
  the Make Demands stand-in, or should the card name the host in its reason?

## Noticed, not fixed

- In Dee's watcher copy, "The talk of the event" labels the acting guest, Ben, "(you)" as well as Dee's own
  row. Seen in the watcher copy's text; not checked against `main`'s copy, so it may predate this change.
