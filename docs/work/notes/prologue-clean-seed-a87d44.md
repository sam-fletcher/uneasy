# Prologue cleanup: dev seeds for the middle of the Prologue, one e2e claim helper

Branch `claude/prologue-clean-seed-a87d44`, stacked on `claude/prologue-rounds` (PR #414). No tracker
item came with it, so none is deleted. No game behaviour changes.

## What changed and why

Every Prologue session had to drive a game into the middle of the Prologue by hand (about nine claims
picked by tile name), and the driver had been written six times, each restarting its tile counters on
every call. The dev seed also reached only `main_event`, `shake_up` and `prologue_closing`.

- **Two new phases on `POST /api/dev/seed`** (no new route; `cmd/server/main.go` untouched):
  - `prologue_choosing`: `round` (1–3, default 1) is the open round and `claims` (0 to players−1,
    default 1) is how many players have claimed in it. Earlier rounds are complete.
  - `prologue_ranking`: every claim made, a declare step open, at least one player holding ANY.
  - Both take `players` (2–5) and refuse the other seeds' options with a 400, so a request never
    quietly does less than it says.
- **They run the real claim route.** `handler/dev_prologue.go` seats the table the way
  `CreateTable`/`JoinTable`/`StartPrologue` do (the lobby is mirrored by hand, as gametest does for
  every phase), then calls `ChoosePrologue` itself in-process, once per claim, by whoever the round says
  is first owed, over a fixed pick list (`devProloguePicks`, fifteen tiles, seat × round). A later rule
  change flows through the seed. The picks are built so round 1 leaves seat 2 holding a no-asset ANY (so
  the ranking step is always open, at 2–5 players), round 2 has takes, and all three sheets appear.
  `prologue_ranking` fails the seed if the step lands on `closing`, which would mean a rule change settled
  the ranking by itself.
- **The response is the existing seed's**: game id, join code, phase, players in seat order. No tokens
  are returned (no seed does); log in with `/api/dev/login` as every other seed's callers do. The
  in-process claims use short-lived sessions that are deleted afterwards.
- **One e2e helper**: `frontend/tests/e2e/helpers/prologue_claim.ts` (extended, not a second
  `prologue.ts` beside it). `claimTurns` keeps its place on `Seat.claimed`, so repeated calls continue.
  Also `claimTile`, `openPrologue`, `seatPlayers`, `seedPrologueChoosing`, `seedPrologueRanking`.
  `prologue_copy`, `prologue_screens` and `watcher_ping_row` now use it (the two local `claimTurns`,
  `claim` and `openPrologue` copies and the inline POST are gone). `expectedOutcomes` now calls
  `slotOutcome` from `src/lib/prologue/choosing.ts`: e2e specs already import from `src` (`breakpoints`,
  `boundaryError`), so no copy is left on the browser side.
- `prologue_seeds.spec.ts` is new: each seeded state opens in the browser where it says it is, and a
  spec can carry on claiming from it.
- `docs/DEVELOPMENT.md` documents the phases and the helper.

## How it was verified

All against this branch's own code, on a private database (`uneasy_claude_prologue_clean_seed_a87d44`)
and a private server on :8182.

- `make check-fast`: passes.
- Integration: `TestDevSeed_PrologueChoosing`, `_PrologueRanking` (2 to 5 players) and
  `_PrologueRefusals`; each bitten with `make bite` (the pick list's round-1 ANY pair; the claims
  count; and the in-process request's context, below). The full `make test-integration` run passes.
- e2e, 24 tests, all pass: `prologue_seeds`, `prologue_screens`, `prologue_copy`, `prologue_slots`,
  `watcher_ping_row`, `prologue_claim`. Screenshots at 375px of each seeded state are in the PR.

Not run: the rest of the e2e suite (nothing else touches these helpers).

## Behaviour changes to look at before merging

None in the game. One in the dev tooling: `claimTurns` now continues across calls instead of restarting.
Every existing call site is a single call per game, so no spec's picks changed.

## Open questions for the owner

None.

## Noticed, not fixed

- **A bug the e2e run caught and the first integration test missed:** an in-process request built on
  the caller's context carries the outer chi router's route context, and an inner router then matches
  against the outer's remaining path and answers 404. It only shows when the route is mounted inside
  another router (as the real server does), so the integration harness now mounts the seed the same
  way (`router.Route("/api/dev", …)`).
- `make check-fast` prints two `deadcode` lines for `handler/prologue.go` (`autoResolveAfterRankingEntry`,
  `enterPrologueRanking`: unreachable). Advisory, not from this change, and in a file the brief said to
  leave alone.
- The ranking step may be redesigned by the design board. The seed asserts only that a declare step is
  open and ANY exists, and `prologue_seeds.spec.ts` checks only the `.hand-strip` word "ANY" and the
  title; both will need a look if the board changes the screen.
