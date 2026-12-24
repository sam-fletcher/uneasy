---
title: "Six write routes no screen calls: decide which to remove"
order: 360
---

**Rare:** a player meets one of these only by sending a request by hand.

Found classifying every write route for the move audit
(`handler/move_audit_integration_test.go`): nothing under `frontend/src` sends these six.
A route no screen calls still has to be kept refusing moves, so removing one is cheaper
than fixing what it accepts.
The audit has an entry for each, which goes when its route does; the table leaves that out.

| Route | What else uses it | Could it go? |
|---|---|---|
| `POST /api/tables/{id}/rows/{row}/summary` (`CreateSceneEntry`) | Only `handler/ended_integration_test.go`, which checks a finished game refuses it. No dev tool | Yes. It also answers 500 in the lobby and Prologue (in the audit's known gaps) |
| `POST /api/tables/{id}/rolls` (`CreateRoll`) | `handler/rolls_integration_test.go` drives its roll tests through it, and `handler/last_vote_race_integration_test.go` makes a roll with it | Yes, once those tests make their rolls another way |
| `POST /api/plans/{planId}/redelay-reveal` | `frontend/tests/e2e/clandestinely_liaise.spec.ts` and integration tests (the Liaise ones, the held-broadcast table and the whole-game run); the screen submits through `/api/reveals/{revealId}/submit`, which runs the same transaction | Yes, once those tests use the reveals route |
| `POST /api/plans/{planId}/resolve` | Many e2e specs and integration tests start a plan with it | In principle: the server starts plans itself, and its comment says it has no recovery job. The tests are the cost |
| `POST /api/tables/{id}/pass-focus` | The manual recovery for a failed automatic pass, and many tests | No |
| `POST /api/tables/{id}/endgame` (`SetEndgameMode`) | The facilitator's way to unstick a wrong ending mode | No: its comment says it stays for good |

One thing to know about `/endgame`: switching to Explosive Finale during row 13 while a
turn scene is open leaves the game in the Main Event, and the next move there (claiming a
character in that scene, for one) begins the Shake-Up with the scene still open. The
audit's finale exit case leaves out an open scene for this reason.

The three retired Prologue routes (`place-set-asides`, `committed-hearts`, `done`) are not
listed: they answer a tab still on old code.
