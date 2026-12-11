# Prologue points: one values file, the server computes the board

Branch `claude/prologue-points-one-source-5e16a6`. Built on #432 (merged), so the PR is against `main`.

## What changed and why

The points economy existed twice (Go and TypeScript constants, a TS recompute of the totals) and a slot's
score was stored in the database under a CHECK, so the last three-value tweak cost a migration and ~600
lines of test edits. The owner asked (2026-12-11) for one file, the server alone computing the board, and
the board the same for everyone.

- **One values file:** `game/prologue_points_values.json` (faces, own asset, no-asset slot by kind,
  takenFrom, latenessTotal, twoPlayerRound3Take, boardBase). Go `//go:embed`s it
  (`game/prologue_points_values.go`). The client's copy, `frontend/src/lib/prologue/pointsValues.ts`, is
  **generated** by `make points-values`, and a Go test fails while it is stale. Why not import the JSON from
  the frontend: `//go:embed` can't reach outside its package, so the file has to sit in `game/`, and the
  frontend's Docker build stage and its dev container only see `frontend/`; importing it would have meant
  changing both and Vite's `server.fs.allow`. The cost: a tweak is one edit plus one command.
- **Slots store a kind** (migration 079): `prologue_slot_anys.kind` is `moved` or `held`; the old
  `points` column and its CHECK are gone. Rows convert 16 to moved and 8 to held; a row with no score
  (NULL) keeps no kind and scores nothing, as before.
- **The server computes the board** (`handler/prologue_standing.go`): totals per player per track plus the
  order per track (tie rule applied), as `standing` on the claim broadcast, the claimer's reply and
  `GET /prologue/cards`. It carries `claims_made`, so a client keeps the newest and drops an older one
  whichever claim's event lands first. The open round is worked out from the same claims the totals read
  (`game.OpenRoundOf`), and the claims are read before the cards, so a peer never counts before its round
  ends: the standing is identical for every viewer and shows nothing sealed. The only event that moves a
  number is a claim (a round's end comes with the claim that ends it; the ranking claim's standing equals the
  scores kept). `slot_anys` and `takes` left the payloads: nothing reads them.
- **The client draws it** (`standing.ts`): `trackPoints`, `rankTracks`, `pointsFactsOf`, the facts types and
  `applySlotAnys`/`applyTakes` are deleted. `points.ts` keeps the per-slot preview, the sealed-peer line and
  board helpers, all reading the generated values; `PrologueHelp`'s one number reads it too.
- **Tests that don't pin the shipped values:** the totals' case table (Go only now) is scored by a fixed copy,
  `game/testdata/prologue_points_values.json`; the slot-preview cases name their value by path in the shipped
  file ("cardFace.K", "noAssetSlot.held"). E2E specs read `POINTS_VALUES` instead of literals. So a tweak
  changes the JSON, the generated file, and no test.
- `docs/DEVELOPMENT.md` has "Tuning the Prologue points".

## How it was verified

All against this branch's code:
- `make check-fast`: passes (squawk on migration 079 included).
- `make test-integration` on a private database: passes, all packages.
- e2e `prologue_*` and `start_prologue` (25 tests) against a server built from this branch: pass.
- Each new test bites (`make bite`): sealed-peer standing (open round off by one, and the open round
  replaced by "closed"), the broadcast without its standing, migration 079's swapped mapping, the values copy
  out of step, `newerStanding` reversed, slot preview with a literal, help with a literal, `isApplicableClaim`
  without the standing check.
- 375px, before (main with #432) and after (this branch), same seeded game (3 players, round 2, one claim
  in): alice's and bob's board mid-round, and alice's board after bob's claim landed live with no reload,
  are pixel-identical (byte-identical PNGs).
- **Deploy rehearsal:** old build serving a seeded game in round 2 (stored 16/8 slots, a peer sealed), the
  server stopped and this build started on the same database (migration 079 ran): a fresh load of the same
  game shows byte-identical board numbers. The tab left open across the deploy, still on the old client,
  shows the table's error fallback ("Something went wrong displaying this part of the table", Try again /
  Reload the page) as soon as the next claim lands.
- Not run: the rolling overlap of an old and a new server (accepted by the owner); Safari/real phones.

- **Review sweep (a retune must break nothing):** every test that named a value now reads it (the board
  base, the peer faces and the help's number in `prologueScreens.test.ts`; the two hand-scored ranking
  integration tests). As a check, every value in the JSON was changed at once (faces, own asset, both slot
  values, takenFrom, lateness, the two-player take, the base), `make points-values` run, and Go unit, the
  full integration suite, Vitest and the 25 Prologue e2e specs all passed, the fixture-pinned totals
  included; then reverted. `ParsePointsValues` now refuses a missing key (it used to read 0), the client
  types the slot kinds (`SlotKind`), and `GET /prologue/cards` reads cards, round and standing in one
  read-only REPEATABLE READ transaction.

## Behaviour changes to look at before merging

- **A tab open across the deploy** breaks at the next claim: the old client reads `slot_anys` from payloads
  and the cards read, which no longer carry them, and its Prologue panel falls to the error fallback until
  reloaded (the app's update banner also offers a reload when the tab regains focus). Nothing is written
  wrong; the Prologue is the only panel affected.
- **A brief double count at a round's end:** the claim that ends a round sends `choice_claimed` (its
  standing already counts that round's peers) and then `turn_advanced` (the round moves on). Until the
  second lands, the sealed-peer line under the board, which is drawn from the cards and the round, can
  still list those peers beside totals that already include them. It lasts the gap between two frames.
- The board updates when the server's broadcast arrives for everyone; the claimer's own reply carries the
  standing too, so their board does not wait for the broadcast.

## Open questions for the owner

None filed.

## Noticed, not fixed

- `loadPrologueTurns` and `game.OpenRoundOf` both work out the open round (one from grouped counts, one from
  the claims list); an integration test compares their rounds only indirectly. Worth merging them if the
  round rule ever changes.
- `docs/work/questions/prologue-two-player-round-3-take-asks-for-a-track.md` still names `points.ts` as where
  the two-player take's 0 lives; it now lives in the values file (`twoPlayerRound3Take`).
