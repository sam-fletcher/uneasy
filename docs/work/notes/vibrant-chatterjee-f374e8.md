# Handler tests: wait on a signal, not a fixed sleep

## What changed and why

Two fixed sleeps in `handler/` tests are gone.

- **`captureFrames`** (`handler/secrets_frames_test.go`) no longer sleeps
  100 ms "for the hub". The func it returns now sends a `test.marker` event
  through the same hub and waits, up to 10 s, until that marker reaches the
  captured client, then returns the frames received before it (markers
  filtered out). The hub's broadcast channel is FIFO and handlers queue their
  frames before the response returns (a held transaction releases on commit,
  still before the response), so every frame a finished request sent arrives
  before the marker. The repo already used this idea for live sockets
  (`markerEvent`, `framesUntilMarker`); this applies it to the connection-less
  capture. Each call carries its own sequence number, so two captured clients
  on one hub don't mistake each other's marker. If the marker never arrives
  (client dropped, hub gone) the test fails with that message instead of
  reading a short list.
- **`TestTyping_RelaysTheSpeakingAsAsset`** (`chat_pings_integration_test.go`)
  waits with `require.Eventually` on `IsAccountOnline` for both players, as
  `accounts_tables_integration_test.go` does. Presence is counted at hub
  registration, and the client joins the hub's set just before, so "online"
  means broadcasts reach it.

### Per caller

One mechanism serves every caller, because every one of them is either
"this frame must have arrived" or "this frame must not have". The marker makes
both checks read a stream known to have caught up. No caller kept a wait.

| Caller | Kind | Red when |
|---|---|---|
| `broadcast_after_commit` held routes, `InTx` (3 tests) | expects the exact frame list; rollback must send none | frames never sent / rollback releases them |
| `ending_vote` two final votes | expects `endgame.mode_set` exactly once | never sent / sent twice |
| `plan_clandestinely_liaise` keep-secret (906) | expects `secret.created` | never sent |
| `plan_handlers` hide-source (525), secret prepare (608) | expect `secret.created` | never sent |
| `plan_handlers` foreign asset (656) | proves none arrived | refused prepare announces |
| `plan_clandestinely_liaise_secret_text` (237/238) | expect `secret.created`, prove text never arrives | never sent / text broadcast to all |
| same file, stand-in test (311) | proves the text never arrives at the bystander | text broadcast to all |
| `reveals_delay_races` | proves a rolled-back face announced nothing | rollback releases frames |

## How it was verified

Against this branch, on a private database:

- `make check-fast`: passes.
- `make test-integration`: passes (whole repo).
- Each change shown going red by temporary mutation, reverted afterwards:
  - `broadcastEvent` sends nothing: held routes (8 cases), both `InTx`
    tests, ending vote, liaise keep-secret (2), spread-rumors secret and
    hide-source fail.
  - `announceSecret` also broadcasts the secret text to everyone: both
    liaise text-reaches-nobody tests (bystander, stand-in) fail.
  - a refused prepare still broadcasts `secret.created`: the foreign-asset
    test fails.
  - `Held.Discard` releases instead of dropping: held-route rollback cases,
    `InTx` rollback, delay-reveal placement failure fail.
  - a nested `Hold` releases to the real Manager on the inner commit:
    `TestInTx_NestedReleasesOnlyWithTheOutermostCommit` fails.
  - `endgame.mode_set` broadcast twice: the ending-vote test fails.
  - `presenceInc` never counts: the typing test fails after its 10 s deadline.

Not run: Playwright e2e, nothing on screen changed. A race-detector run of the
handler suite was not done.

## Behaviour changes to look at before merging

None in the app; test code only. The tests no longer have a 100 ms pause per
`frames()` call, so some run slightly faster.

## Open questions for the owner

None.

## Noticed, not fixed

- #328 edits `plan_clandestinely_liaise_secret_text_integration_test.go`, a
  caller. It was open (not merged) when this was built; this branch doesn't
  touch that file, so the two shouldn't conflict.
- `handler/plan_write_races_integration_test.go:296` still has a 10 ms
  `time.Sleep` (outside this item).
