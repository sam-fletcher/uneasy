# festivity-locking — hand-over note

Branch `claude/objective-hofstadter-e1f8af`. Built from
`docs/work/next/festivity-routes-unlocked-read-modify-write.md` (deleted). Follows
`notes/plan-write-races-02cd68.md`, whose shape this uses.

## What changed and why

**The problem.** Host Festivity has no phases: guests roll, choose, insist and challenge as they
please, and each route loaded `resolution_data`, edited the festivity and saved the whole blob back
with no lock. Two requests at once kept only the later save's copy, and their effects had been decided
on a stale read: two guests opting out lost one opt-out (and one make the host earned); a double tap
on the host's last make ran the effect twice (two rumors, two peers, two nested duels).

**The shape** (`handler/plan_host_festivity_lock.go`, `hfRunLocked`): one transaction through
`deps.InTx`, first statement `LockPlanForUpdate` (FOR NO KEY UPDATE; never `games`, never FOR UPDATE).
Everything is decided on the locked row through the transaction's queries: still resolving, the
duel pause, the active roller, the insisted-mar pause, whose turn it is, makes left, the IOU, the pending
challenge, the board the availability answers are computed from. `saveFestivity` runs on the transaction's
queries, so a save cannot put back answers older than the board it saw. Every effect is in the same
transaction (rumors, drafted and claimed peers, disagreement, break-self, the guest's roll with dice and
participants, the nested duel an accepted challenge spawns, the end-event's lapsed makes, broken
abandoned peers, arriving drafts, the plan's resolution). A refused or losing request rolls back whole.

**Announcing after the commit** (`hub/held.go`, new). The effect helpers write a row and announce it
in one function (`breakAsset`, `takeAssetEffect`, `materializeDraftPeer`, `EmitSystemPost`), so
inside a transaction they would announce before it commits. `Manager.Hold()` returns a `Held`
whose `Manager()` keeps every event in order; `hfRunLocked` hands the closure a `PlanDeps` on the
transaction's queries with that manager, then `Release()`s after the commit or `Discard()`s after a
rollback. The route's own broadcasts, row-state pushes and the roll's stage advance run after
`hfRunLocked` returns. This is the shared mechanism `next/broadcast-after-commit.md` asked for; I edited
that item to say what is done and what is left (other callers adopting it).

**Every route, with its verdict**

| Route / writer | Verdict |
|---|---|
| `guest-roll` (opt-out and roll) | **Converted.** Roll, dice, participants and recorded id commit with the state; `advanceToLeverage` (the roll's own flow) stays after the commit. |
| `guest-choice` | **Converted**, with the option's effect. |
| `insist-host-mar` | **Converted** (the IOU is spent once). |
| `resolve-host-mar` | **Converted** (apply, settle and the queue in one commit). |
| `host-choice` incl. `challenge_duel` | **Converted** (makes-left read on the locked row). |
| `challenge-duel` | **Converted.** |
| `respond-challenge` accept and decline | **Converted**; the nested Propose Duel is created in the same transaction as the pause on it. |
| `end-event` | **Converted**; the two nested transactions the options had (claim a draft, settle drafts) are folded in. |
| Options (`plan_host_festivity_options.go`) | The two `InTx` blocks took **no plan lock**: they only covered their own writes. Folded into the route's locked transaction (a nested `deps.InTx` opens a second connection that waits on the plan lock the outer one holds). Appliers run on the transaction's deps. |
| `hfHandler.OnResolve` | **Left**: runs from `startPlanResolution`, whose deps have no pool, so it can't open a transaction. Filed: `next/festivity-state-writers-outside-the-routes.md`. |
| `hfFestivityAfterDuel` (duel resolution) | **Left**: its caller isn't in a transaction. Same item. |
| `CanComplete`, `ApplyChoice`, `ResolvingWaitees`, `ResolvedDescriptor`, `PlanSceneParticipants` | Read only, or no-ops; nothing to convert. |

Lock order is plan row only; no asset row is locked (see "Noticed"). No migration. A festivity parked
mid-event carries on unchanged: nothing about the stored shape moved.

## How verified

- `make check-fast`: passes (lint 0 issues, deadcode, Go unit, svelte-check, Vitest 3098).
- `make test-integration`, whole suite, on a private database
  `uneasy_claude_objective_hofstadter_e1f8af` (not `uneasy_test`): passes (`handler` 347s), re-run on the final tree after review.
- New tests, `handler/plan_host_festivity_races_integration_test.go` (barrier, fresh game per round, ten
  rounds): 13 tests, **11 fail on `main`'s route code and pass here** (run by copying the test file into a
  clean checkout of `main`'s tip). The two that pass on `main` (two guests rolling at once, the host ending
  as the last guest opts out) are held there by the one-open-roll index and the end-event gate; kept as
  guards. Covered: two guests opting out; one guest opting out twice; opt-out beside the host's make;
  insist beside the host's make; a roll beside an opt-out and beside the host's make; the host's one
  make spent twice (one rumor); a drafted peer claimed twice (one peer); a challenge accepted twice
  (one nested duel); the end beside the last opt-out; availability recomputed after the lock (the plan row
  is held, the board changes under the parked request); an end-event failing halfway leaves no peer, no
  log line, no ended plan. `hub/held_test.go` covers hold/release/discard and that a held proxy never blocks a registration.
- **The hub wiring** (`plan_host_festivity_hub_integration_test.go`): a real WebSocket client on the game.
  One test proves a failed `end-event` announces nothing. The other makes the database hold the commit for
  0.6s (a deferred trigger on `rumors`) and proves the first event of a host's rumor make arrives only once
  its rows are readable from another connection. Run against a deliberately broken `hfRunLocked`: with
  the real manager instead of the held one, both fail; with `Release()` in place of `Discard()` on error, the
  failed-end test fails (the other passes, as it should).
- e2e `host_festivity.spec.ts` (12 tests, run before the review changes, which touched only tests, a guard on the held proxy and comments) against this worktree's own server (`make build`, port 8173, its own
  database): 12 passed. That run exercises live events, so a held event reaching a connected browser after the
  commit is covered by the UI updating.
- Server-only change: no screenshots.
- **Not run:** two real browsers acting at the same instant (the integration tests drive the router
  directly); Postgres deadlock behaviour under load beyond the repeated rounds above.

## Behaviour changes to look at before merging

- A refused request now returns its error after rolling back, so its **log row is not left behind**. Log rows
  written by helpers inside the transaction are inserted in it and broadcast after the commit; the brief said
  "log lines after the commit", this reads it as "none survive a rollback, none is announced early". A failed log
  insert used to be swallowed; inside a transaction it would fail the request (500) instead. Not
  seen in any test.
- The order of events changed slightly: a challenge's log-post event now goes out before `challenge.issued`
  (it used to follow it); the host-choice / resolve-host-mar Make Demands stand-in check is made before the lock
  (the early 403) and again on the locked row.
- Status/message of every refusal is as before. 500s now carry the underlying error (`respondHTTPErr`) in
  place of `respondInternalErr`'s fixed text.
- If `advanceToLeverage` fails after a guest's roll committed, the roll exists at the leverage stage and
  the guest's id is recorded (the same as before).
- A rolled-back request still sends `plan.updated`/row state at request end (`AnnouncePlanChanges`); a harmless refetch.

## Open questions for the owner

None.

## Noticed, not fixed

- `next/festivity-state-writers-outside-the-routes.md` (new): `OnResolve` and `hfFestivityAfterDuel`.
- No asset row is locked. Two festivity routes cannot collide on an asset (the plan lock orders them), but a
  festivity break/take/disagreement can still interleave with another plan's route or a roll's leverage on the
  same asset. Same as the decree join's note in `notes/plan-write-races-02cd68.md`.
- `hfApplyOption`'s appliers are now only safe inside `hfRunLocked`: the claim-a-draft applier no longer saves
  or opens a transaction itself. Its only non-route caller, a test in `laws_rumors_write_paths_integration_test.go`,
  applies a rumor, which is unaffected.
- `end-event` now changes several of one player's assets in one transaction that holds the plan lock; Make
  War's join takes `LockAssetsByOwner … FOR UPDATE` on the same assets, so the two could wait on each other
  in opposite orders. Postgres fails one side with a 500 instead of hanging. Recorded in the filed item.
- The old guard helpers were renamed (`hfRefusePaused`, `hfRefuseActiveRoll`, `hfRefuseMarOwed`: they return the
  409 instead of writing it); same rules, same messages.
- The nested duel's `plan.resolving` payload still carries the plan row from before its status flip
  (`respond-challenge`); unchanged from before.
- Sibling sessions (duel setup, Chronicle, Introductions, Liaise) can adopt `hub.Held` the same way.
