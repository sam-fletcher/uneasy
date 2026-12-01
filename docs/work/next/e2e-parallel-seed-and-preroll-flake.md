---
title: "e2e: dev seed races under parallel workers; pre-roll rumor field times out"
order: 78
---

Found while checking the Spread Rumors read race (PR #195, hand-over note `step5-race-b6807e`).

1. **`POST /api/dev/seed` races itself under several workers.** It looks up each account by
   username, then creates it if missing. Two workers seeding the same names (`alice`, `bob`, …)
   can both miss the lookup, and the second create fails with `duplicate key value violates
   unique constraint "accounts_username_lower"`. The result: `--workers=6` runs of seeded specs
   fail at seeding (9 of 12 repeats of `spread_rumors_open_blank` on that branch). Fix in the
   handler: create-or-get in one statement (`INSERT … ON CONFLICT` on the lower-cased name, then
   read it back), so a parallel seed cannot fail. Check the other dev get-or-create paths too
   (`dev.go` login).
2. **Two six-worker failures at the pre-roll "The rumor" field.** In
   `frontend/tests/e2e/spread_rumors_open_blank.spec.ts`, after the prepared plan is seen and
   `/api/dev/advance-row` answers ok, the field did not appear within 5 s (2 of 12 at
   `--workers=6`). Not the plan read: that had already passed. Find out whether the reload
   races the resolution (the pre-roll is rendered after the advance broadcast), and whether the
   wait needs a longer or a state-based timeout, rather than raising the default.

Repro: `E2E_BASE_URL=… npx playwright test spread_rumors_open_blank --repeat-each=12 --workers=6`
against a server on a private database.
