# Revising a secret

## What changed and why

A writer can now revise a secret: while they still own the asset, no other player can read it, the
game is still on the row it was written on, and it hasn't ended. The lobby and the Prologue count as
row 1; the Shake-Up is one window.

- **Migration 082** adds `secrets.written_row` (set by `CreateSecret`'s INSERT) and the view
  `revisable_secrets`, which is the whole rule. The revising `UPDATE` and the `revisable` flag on the
  visible-secrets responses both read it. Backfill: row 1 for games not yet past row 1; every other
  old secret stays fixed.
- **`PUT /api/assets/{assetId}/secrets/{secretId}`** locks the row, then updates. The lock makes it
  wait for a plan's grant that hasn't committed yet, which the `UPDATE`'s `WHERE` alone would miss.
  `secret.revised` names only the asset (a secret id would tell everyone which hidden secret
  changed), and the log says "X revised a secret on Y" at Trace.
- **Retinue:** a revisable secret on your own card opens in place when tapped. A row advance now
  refetches the visible secrets, so the line locks without a reload.
- **The write field's limit** ("until Row 3 begins") is the server's: `secret_revisable_until` on
  `GET /state` and on `row.advanced`. The client prints it.
- **Two refusals** (owner, 2026-12-13), each naming the rule: "Someone has learned this secret…" for
  a grant, and "A new row has started…" for every other way the window closes. A writer who lost the
  asset gets the owner refusal a note edit does.

A future migration that changes a column the view reads has to drop and recreate the view.

## How it was verified

All against this branch's code, on private databases.

- `make check-fast` and the full `make test-integration`.
- New integration tests in `handler/secret_revision_integration_test.go`: each refusal, the own-break
  case, the game's end, the grant in flight, the backfill, and a second player's socket frames and
  log. Each rule was broken on purpose with `make bite` and its test failed.
- The secret, retinue, rumor, Liaise, Seek Answers, help, saved-text and sheet specs (77) against a
  server built from this branch; after the review's changes, the secret and retinue ones again. The
  rest of the e2e suite was not run.
- At 375px, before and after on one database. The refused save and its message were looked at in a
  one-off browser run; the permanent spec doesn't press Save on a locked secret, because the 409 it
  logs would need a new entry in `tests/e2e/allowedConsoleErrors.ts`, which is at its cap of 11.
- Not tried on a real phone.

## Behaviour changes to look at before merging

- A revisable secret looks the same as a locked one until tapped, as a note does.
- Saving the words unchanged closes the field and logs nothing.
- Secrets in games already past row 1 can't be revised.

## Open questions for the owner

None.

## Noticed, not fixed

- Writing a new secret isn't refused once the game has ended, though revising one is. Tracked in
  [secret-write-after-game-end](../next/secret-write-after-game-end.md).
