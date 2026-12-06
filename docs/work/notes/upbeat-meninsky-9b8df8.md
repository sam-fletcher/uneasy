# Blue dot for a Liaise secret a stand-in typed

## What changed and why

In Clandestinely Liaise's Secrets We Keep, a Make Demands perform-steps winner can
type the preparer's secret. The secret is stored with the preparer's seat as its
author, and the blue dot's two grant queries skip an author, so the preparer never
got a dot (on the asset's eye or its secret line) for words they never wrote.

`clKeepSecretInTx` now records one `secret_learned` news row for the seat when the
caller is not the seat (`handler/plan_clandestinely_liaise_phases.go`). New query
`RecordSecretLearned` (`db/queries/asset_news.sql`), wrapped by `recordSecretLearned`
(`handler/asset_news.go`):

- `for_player_id` is the seat, so only the seat's `ListUnseenAssetNews` returns it;
- the same Main Event / Shake-Up phase rule as the other news queries;
- a `NOT EXISTS` on (secret, player, `secret_learned`) makes a repeat insert add
  nothing. The route's own "already kept" guard, read under the plan's row lock in the
  same transaction, already makes a double tap a 409 that rolls everything back, so
  this is a second layer.

Rejected (the coordinator's call): recording the typist as the secret's author. It
needs a column and a migration, and every reader of a secret's author would have to be
re-checked first. No migration here; the author stays the seat, and who can read the
secret is unchanged.

Spread Rumors, the other place a stand-in writes a secret, makes the writer the author
and grants the preparer visibility through `AddSecretVisibility`, which records the
news itself. That fits there because the preparer is not the author. In Liaise the
author is the seat, so the grant would be skipped, hence the direct insert.

## How it was verified

- Two new integration tests in `plan_clandestinely_liaise_secret_text_integration_test.go`:
  `TestLiaise_KeepSecret_AStandInsSecretIsNewsToTheSeat` (the seat has one
  `secret_learned` for that secret; the winner, partner and bystander have none; a retry
  is a 409 and leaves one row; calling the insert again adds none) and
  `TestLiaise_KeepSecret_ASeatsOwnSecretIsNotNewsToIt` (both seats writing for
  themselves leave nobody any news). The first failed before the fix ("[] should have 1
  item(s)") and passes after; the second passes both ways, as it pins today's behaviour.
- `make check-fast` passed. `make test-integration` ran against a private database,
  never `uneasy_test`.
- 375px screenshots of the preparer's own retinue, served from this worktree on a private
  database: before the stand-in writes there is no eye or dot on the main character; after,
  it shows the eye with "1" and the blue dot. (Parked with a throwaway integration test,
  not committed.)

Not run: the Playwright e2e specs (server-only change, no frontend file touched).

## Behaviour changes to look at before merging

- A preparer whose Make Demands stand-in typed their secret now sees the blue dot on that
  asset (and on the "You" retinue chip) until they open it. Nobody else's dots change.
- Nothing about who may read a secret changes. The stand-in still cannot read the secret
  they typed.

## Open questions for the owner

None.

## Noticed, not fixed

- If one player held both seats (a stand-in who is also the partner), the partner seat
  is written by its own player (no row) and the preparer seat by the stand-in (a row for
  the preparer). That follows the rule as built; no test pins it.
