# Hand-over: prologue-clean-small-checks-114666

## What changed and why

**1. A test that the client's event names exist on the server.**
`model/ws_contract_test.go` parses `model/ws.go` with `go/parser` and collects
every `Event*` string constant. It reads `frontend/src/lib/ws.ts` (the
`EventTypes` object) and `frontend/src/lib/prologue/channel.ts` (the keys of the
`PrologueEvents` interface) as text and fails when a client name matches no
server constant. A rename on one side used to drop the event on the other
without any signal.

- `demand.*` (seven names) are sent by the server but their constants are
  handler-local (`demandEvent*` in `handler/plan_make_demands.go`), not in
  `model/ws.go`. They sit in `serverDeclaredElsewhere`, and the test checks
  each literal is still in that file and that the entry is still needed. Moving
  the constants into `ws.go` is a `handler/` edit outside this brief.
- The test logs (does not fail on) server events no client file names. Today:
  `duel.stakes_revealed` and `plan.sp_recursive`.
- `ws-handlers.ts` does not compare event strings: it switches on
  `EventTypes.*`, so it adds nothing beyond `ws.ts`, and the test does not
  parse it.
- No client-only names needed an allowlist entry: `uneasy:typing` and friends
  are window events, and `typing.start`/`typing.stop` are commands, not events.

**2. The literal 4s (`docs/work/next/marginalia-slot-limit-literal-4.md`, deleted).**
These are positions, so each check now names the upper bound the way the item
suggests:

- `game/main_character.go`: `pos > MaxMarginalia`.
- `handler/assets_marginalia.go` (UpdateMarginalia): `pos > maxMarginalia`,
  the handler's alias of `gamepkg.MaxMarginalia`.
- The doc comment at `handler/assets_marginalia.go:97` now says
  `max MaxMarginalia total`.
- Both user-facing error messages that said "must be 1–4" now format the
  constant (`fmt.Sprintf`), so the text cannot drift from the check. The
  rendered text is unchanged while the constant is 4.

Left alone as the item says: the prose-only comments in `handler/assets.go`
and `handler/shake_up_effects.go`.

## How it was verified

Against this branch's code, on private database
`uneasy_claude_prologue_clean_small_checks_114666` (dropped after the run):

- `make check-fast`: exit 0.
- `make test`: exit 0.
- `make test-integration-run RUN='Marginali|MainCharacter|Marginal' PKG=./handler/...`:
  84 tests pass.
- `make test-integration` (full suite, same database): exit 0; every package
  `ok` (handler took about 3 minutes).
- Bite: `make bite` on `model/ws.go`, renaming `EventHeartbeat`'s value from
  `"heartbeat"` to `"heartbeet"`. The unbroken file passes; the broken one fails
  with `client event "heartbeat" has no Event* constant in model/ws.go`; the
  file is restored.

Not run: no UI change, so no screenshots, and no e2e.

## Behaviour changes to look at before merging

None intended. The two error messages are formatted from the constant and read
the same while it is 4.

## Open questions for the owner

None.

## Noticed, not fixed

- The `demand.*` events should move into `model/ws.go` as `Event*` constants,
  with `handler/plan_make_demands.go` using them. Then delete the
  `serverDeclaredElsewhere` entries. Out of scope: it edits `handler/`.
- `duel.stakes_revealed` (server) has no client handler, and `plan.sp_recursive`
  (server) has none either. Check whether that is intended. The test only logs
  them.
