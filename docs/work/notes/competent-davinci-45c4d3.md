# Hub tests on `testing/synctest`

## What changed and why

Every test in `hub/` now runs in a `synctest.Test` bubble, and the warm-up tests
in `cmd/server/` do too. Inside the bubble `synctest.Wait()` returns exactly
when the hub has finished reacting, and `time.Sleep` moves a fake clock, so the
tests assert exact timing instead of polling a real one. `waitFor`, `waitIdle`,
`fakeClock` and every real sleep are gone.

- **New: the dead-peer test** (`hub/dead_peer_test.go`). A real WebSocket
  connection runs inside the bubble (spike below). A peer that never answers
  is pinged at exactly 30s, closed at exactly 40s (`pingInterval + pingTimeout`),
  and forgotten 5s later, when the library's close handshake gives up. Nothing
  arrives 1ns early at either boundary. The mirror test: a peer that answers
  stays online across five 40s windows.
- **Production changes, both removals of a test hook** (the brief allowed
  these):
  - `Hub.heartbeatEvery` is gone; `run()` uses `heartbeatInterval`. The tests
    now use the real 30s.
  - `dbWarmer.now` is gone; `warmup.go` calls `time.Now()`. The bubble's clock
    is what the tests step, so the injected clock was dead weight and removing
    it made `warmup.go` smaller. (Brief step 2: it could lose its injection
    without adding complexity, so it did.)
- **`hub/main_test.go`**: a `TestMain` that fails the run on a leaked goroutine.
- Two assertions are stronger than before: the heartbeat tests now check a
  beat arrives at exactly one interval and not a nanosecond earlier, and the
  full-client test also checks the beats *resume* once the client reads again
  (before, it only checked the client wasn't dropped, after a sleep that could
  never have failed for the right reason).

## Spike: coder/websocket inside a bubble

Works. `httptest.NewTestServer` exists in Go 1.27: it serves over an in-memory
network (`example.com`) unless you call `Start()`, which would use real
loopback. Call `srv.Client()` to start it and dial with
`websocket.DialOptions{HTTPClient: srv.Client()}`. Its fake connections are
durably blocking, so `Wait` settles and the clock advances. A real loopback
socket would not (blocked network I/O is not durably blocking).

Two traps found on the way:

- **The silent peer is a raw-frame reader, not a `coder/websocket` client.**
  A library client that merely doesn't `Read` is silent too, but then the hub
  is only observed dropping at 45s, so the exact 40s can't be shown. The test
  upgrades by hand and parses frame headers, timestamping each ping and close.
- **`CloseRead` is not a "reads and answers pings" helper.** It closes the
  connection with a policy violation on the first data frame, and the server
  sends presence the moment you register. The answering-peer test uses a
  plain `Read` loop.

The 5s after the close frame is `coder/websocket`'s close-handshake timeout
(`close.go`), not ours. The test names it `closeHandshakeGrace`; a library
upgrade that changes it fails that one assertion with a clear message.

## Leak checks (what is real in Go 1.27)

1. **`synctest.Test` itself**: it fails a test that leaves a goroutine blocked
   (`panic: deadlock: main bubble goroutine has exited but blocked goroutines
   remain`). This is the check that matters for the hub: a hub that is not
   stopped is parked in `run()` forever. Proven: removing `stop(h, c2)` from a
   test fails it. Each test therefore `defer`s `stop`, so a test that fails
   midway reports its own message rather than that panic.
2. **`runtime/pprof` `goroutineleak` profile** (on by default in 1.27, no
   GOEXPERIMENT needed), checked in `TestMain`. Catches goroutines blocked for
   good on something unreachable, outside any bubble. Proven with a probe
   test that leaked a goroutine: the run failed with the stack. Two gotchas:
   `Count()` reads 0 until a `WriteTo` has run the leak-detecting GC, so
   `TestMain` writes first. And it cannot see a goroutine parked on a still
   reachable hub channel, which is why (1) is the main check.

## Every old sleep and poll, and what replaced it

`hub/hub_test.go` (old line → now):
| Old | Replaced by |
|---|---|
| `:23-33` `waitFor` + its 2ms sleep | deleted |
| `:44` die when last client leaves | `synctest.Wait()`, then `m.Get` |
| `:66` survives while clients remain | `Wait()`, then `drain` |
| `:79`, `:95` GetOrCreate replaces dead hub | `Wait()`, then `m.Get` / `drain` |
| `:116` `Sleep(1µs)` spin, `:119` | `Wait()` after each `Broadcast`, then `m.Get` |
| `:152`, `:157`, `:164`, `:167` presence refcounts | `Wait()` after each step |
| `:176`, `:183` force-dropped presence | `Wait()` |
| `:207`, `:216` heartbeat to every client (`heartbeatEvery = 5ms`) | real 30s on the fake clock: 0 beats at 30s−1ns, 1 at 30s, 3 more over 90s |
| `:235` `heartbeatEvery = 1ms`, `:247` `Sleep(30ms)` then assert nothing | `Sleep(5×30s)` + `Wait()` then assert, plus beats resume after a read |

`hub/held_test.go`: `:46`, `:73`, `:133`, `:143` `waitFor` → `Wait()` then assert
the frames; `:102` `time.After(1s)` → `Wait()` then a non-blocking read of `done`
(a goroutine stuck on the proxy leaves it empty).

`hub/prepare_plan_draft_test.go`: `:33` `waitFor` → `Wait()`; `relayDraft` wraps
its own bubble, since several tests call it in a loop.

`cmd/server/warmup_test.go`: `fakeClock` and `waitIdle` deleted; `clock.advance`
→ `time.Sleep`; `waitIdle` → `Wait()`. The old tests stepped to ±1s of the
interval; they now step to exactly ±1ns (the `<` vs `<=` boundary, below).

## How it was verified

- `go test -count=20 ./hub/`: **2.3s → 0.5s** wall (reported by go: 2.312s → 0.187s).
  `-race`: **15s → 2.5s** wall (reported 3.6s → 1.5s). `-count=100 -shuffle=on`
  of the hub and warm-up tests passes. `-race -count=20` of the warm-up tests passes.
- **Each conversion bites** (reverted after each):
  - `writePump` waits `2*pingTimeout` for a pong → the dead-peer test fails
    ("no frame has arrived yet" at the 40s close).
  - the heartbeat drops a full client → `TestHeartbeatSkipsAFullClientWithoutDroppingIt`.
  - `warmup.go`'s `<` becomes `<=` → both warm-up tests fail. The old ±1s
    steps could not have seen this.
  - an un-stopped hub → the bubble's deadlock panic (leak check 1).
- `make check-fast` green.
- **Did not run:** `make test-integration` (nothing here touches the database
  or `handler/`; the only non-test change is two removed fields), e2e.

## Behaviour changes to look at before merging

None at runtime. The two production edits delete a field each and have the
same value they always had in production (`heartbeatInterval`, `time.Now`).

## Open questions for the owner

None.

## Noticed, not fixed

- `handler/` still has ~25 real `time.Sleep`/`waitFor`/`time.After` sites in its
  tests (the brief said to leave it alone). Most of those talk to Postgres over
  a real socket, which is not durably blocking, so synctest likely cannot take
  them as they are; only a test that fakes the database layer could. Worth a
  look per site, not a sweep.
- `cmd/server`'s `TestFrontendWarmsOnlyForCookiedIndex` fails in a fresh
  worktree until the frontend is built (`make check-fast` builds it first);
  `go test ./cmd/server/` alone says "no immutable .js asset in the embedded
  build". Unchanged by this branch.
