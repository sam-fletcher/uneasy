---
title: "Checks for server traps the docs only describe"
order: 315
---

Each of these is written down as prose (a code comment or a doc line), and each
could be a cheap test that holds every time instead. Found while moving Claude's
memory into the repo; none exists today. Any one can land alone.

- **Succession order, Go against TypeScript.** `SUCCESSION_ORDER` is in
  `game/succession.go` and `frontend/src/lib/succession.ts`, kept in step by a
  comment. `docs/development/testing.md` says a rule computed on both sides gets
  one shared file of test cases in `game/testdata/`; or a parity test like
  `TestDemandRetargetPlans_MatchesFrontend`.
- **Every game-owned table cascades every foreign key.** An integration test that
  reads `pg_constraint` for keys with `confdeltype <> 'c'` on tables reachable from
  `games`, with an allow-list (`players.account_id`). `TestDeleteGame_CascadesAndIsolates`
  checks a fixed list of tables, so a new table escapes it. The rule is in
  `docs/decisions/recurring-bug-shapes.md`.
- **Every posts list query takes a LIMIT.** A test over `db/queries/posts.sql`
  (the rule is in the `catchUpCap` comment, `handler/posts.go`).
- **The hub tests run with `-race`.** `hub/table_use_test.go` says to, but no
  `make` target or CI job does. A `-race` run of `./hub/...` in the `lint` job, if
  it stays off the critical path.
- **Example pool strings are unique across asset types.** `used` spans the game
  while pools are per type, so a string in two pools burns in both
  (`handler/asset_suggestions.go`). None is duplicated today; a check in
  `game/examples_length_test.go` keeps it so.
- **Every `TransferAsset` caller grants secrets.** A source test that each handler
  file calling `.TransferAsset(` also calls `grantSecretsOnTakeWrites` (both
  callers do today; `takeAssetEffect` is the usual door).
