# Delay reveals: place the plan in the transaction that closes the reveal

Branch `claude/delay-reveal-placement-8118b4`. Item: `delay-reveal-complete-but-plan-unplaced` (deleted).

## What changed and why

The last face of a Make War / Clandestinely Liaise delay vote used to close the reveal in
its transaction and then place the plan (`applyLiaiseDelayResult` / `applyMakeWarDelayResult`)
after the commit. A crash, or a database error, in that gap left a completed reveal, a plan on
no row and nobody with a face left to submit: the table waited for ever. The helpers also
swallowed their own errors.

Now the placement is inside the same transaction:

- `submitDelayFace` calls the apply helper for the reveal's type (new `delayFaceResult.revealType`)
  after the reveal's own announcements, on the transaction's `tx` (its `Q` and its held
  `Manager`). The events keep the order they had.
- Both helpers take `tx *PlanDeps` and **return their errors** (plan/game read, row count,
  the row write, the fall-through's status and token writes, ending the nascent war, listing
  the war's participants). A failure rolls the last face back with it: the player gets an
  error and submits again; the reveal is never complete without a placed plan.
- `delayRevealOverflow` now returns `(bool, error)` and `planFellThrough` returns `error`
  (the only two callers are the apply helpers). The old "a slot we could not read counts as
  spent, so fall through" guess would now have turned a transient database error into a
  permanent fall-through; it is an error that rolls back instead.
- The shared tail of both helpers (row order, `SetPlanRowAndOrder`, reload, `plan.prepared`
  event and log line) is one function, `placePlanOnRow`, which returns the placed plan.
- **The focus pass stays after the commit**, on `context.WithoutCancel` as #252 left it
  (`passFocusAfterDelayReveal` needs the request and `autoPassFocus`; moving it in would
  drag the whole focus machinery into the transaction). A crash after the commit now leaves a
  placed plan with the turn still with the preparer, which `/pass-focus` recovers; it no
  longer strands the table. The route's `broadcastRowState` also stays after the commit.

Callers of the two apply helpers: only `submitDelayFace`, nothing else (grep'd). The liaison's
*redelay* reveal never used them: it finishes in `clFinishRedelayInTx`, already inside the
plan's locked transaction (`clSubmitRedelay`), so it is unchanged.

## How it was verified

- `make check-fast`: green (including the broadcast-after-commit static guard).
- `make test-integration` on a private database: green, the whole suite.
- Two new tests in `reveals_delay_races_integration_test.go`, each for both plan types:
  `TestDelayReveal_PlacementFailing_RollsBackTheLastFace` (the row write fails) and
  `TestDelayReveal_FallThroughFailing_RollsBackTheLastFace` (current row 13, faces 6, the
  fall-through write fails). Each checks the failed face is not recorded, the reveal is open,
  the plan is on no row (and not cancelled), nothing is logged, no event goes out, and a retry
  places or falls the plan through once. **Both fail on `origin/main`** (the request answers
  200 with the reveal complete and the plan unplaced); run there in a scratch worktree.
- Existing `TwoFacesAtOnce_PlanLandsOnce`, `ClientGoneAfterCommit_PlanStillLands` and
  `CompleteFailing_RollsBackTheFace` still pass.
- e2e `make_war`, `clandestinely_liaise`, `clandestinely_liaise_secret_text` against my own
  server on a private database: 39 passed.
- Not run: no screens change, so no screenshots; nothing was run against production.

## Behaviour changes to look at before merging

- A database error while placing now shows the player an error on the last face (they
  resubmit), instead of a 200 with a plan that silently never lands.
- A held-back event order check: `reveal.complete` still goes out before `plan.prepared`.
- No payload shapes change.

## The deploy

A game already parked in the bad state is not repaired by this. The development database
(`uneasy`) holds none: 0 delay reveals, 0 stranded. To check production, run (SELECT only):

```sql
SELECT r.id, r.game_id, r.plan_id FROM simultaneous_reveals r JOIN plans p ON p.id = r.plan_id
WHERE r.reveal_type IN ('liaise_delay','make_war_delay') AND r.is_complete
  AND p.row_number IS NULL AND p.status <> 'cancelled';
```

I filed no repair question: there is no evidence of any such game.

## Open questions for the owner

None.

## Noticed, not fixed

- `passFocusAfterDelayReveal` is still best-effort after the commit; a crash right there
  leaves the plan placed but the focus with the preparer until someone passes it by hand.
- `planFellThrough`'s siblings and `EmitSystemPost` still swallow their own insert errors
  by design (the chat log is best-effort); inside a transaction a failed statement aborts it
  anyway, so the commit fails and rolls back.
