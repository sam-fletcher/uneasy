# e2e: Playwright's fake clock in place of fixed sleeps

Item: `docs/work/next/e2e-fake-clock.md` (deleted by this branch).

## What changed and why

The e2e specs slept in 51 places (`page.waitForTimeout`), about 70 s of a run.
Each site was sorted into one of three kinds and handled by its kind. The full
table, every site with its kind, what replaced it and the seconds saved, is in
the PR description.

1. **A page timer: `page.clock`.** Read-report wait (2 s), long-press hold, draft
   debounce (150 ms), ws.ts's 6 s notice and its retry back-off, and the 2 s gap
   between foreground reads (it is measured with `Date.now()`, which the fake
   clock moves). The clock is installed before `goto`, only in the specs that move
   time, and is never paused, so time also flows by itself and loading and
   reconnecting behave normally. Only the page's time is faked: after a `runFor`
   the spec waits on something visible, because the server and a refused socket
   are real.
2. **Waiting for something to appear: a web-first assertion**, or
   `animationsDone(page)` (new, in `helpers.ts`) for a CSS animation or
   transition, or a gate the test releases itself (the held `/state` in
   `rankings_sheet`).
3. **Proving nothing happened: a signal in place of the time where one exists.**
   `serverHasCaughtUp` (new): the server says something later (a chat post) and
   the spec waits for it on the page's socket, so anything pushed earlier has
   arrived, because a socket delivers in order. `watchFrames` collects the frames.
   `afterTwoFrames` covers the page acting on an answer it was just handed. Four
   sites outside the brief's 44 stay as real waits, with reasons in the table.

The tracker item counted 43 sites in eight specs, and the brief added `tone_coalescing`'s one: 44 in nine specs. A `git grep` finds 51: seven
more in `asset_new_dot`, `make_war`, `news_read_main_event`, `page_cache`,
`prologue_claim`, `resilience` and `spread_rumors_open_blank`. They are sorted too;
three are converted and four are kept.

`connection_notice` also runs the 6 s "Connection lost" threshold of six other
tests on the clock (`dropUntilNotice`): those were `expect(...).toBeVisible({
timeout: 10_000 })`, not sleeps, and cost 6 s each.

`docs/DEVELOPMENT.md` has a short "Waiting in a spec" paragraph so the next spec
starts from these helpers.

## How it was verified

Against this worktree's own server and a private database
(`uneasy_claude_lucid_dubinsky_f76245`), never `uneasy_test`:

- The twelve converted specs (104 tests) passed five runs in a row.
- Each converted mechanism was shown to bite: with one deliberate bug in the app
  at a time (ws.ts no longer cancels the drop's timer on reconnect; every "Try
  now" tap connecting; the read-report hold removed from `ChatPanel`; the
  long-press delay 700 ms; the sheet's text-field guard removed; the "no dot, no
  request" skip removed), the matching tests failed. The source was restored.
- The full e2e suite, once (see the PR for the result).
- `make check-fast`.

Not covered: the `spread_rumors_secret_draft` frames check cannot be made to bite
from the client alone, because the server strips the text from drafts as well
(`hub/prepare_plan_draft_test.go`); the spec still runs the current client end to
end. The nightly workflow was not run on the PR (it runs only for PRs that touch
`e2e-nightly.yml`).

## Behaviour changes to look at before merging

None in the app. In the specs:

- `connection_notice` "a blip that heals" now has the game advance to row 2 after
  reconnecting and expects Row 2, where it expected Row 1: it is the proof that the
  resync landed, which the fake clock needs before it runs past the 6 s threshold.
- `connection_notice` "Try now repeatedly" now counts the sockets the page made
  (one new one for five taps) instead of the open ones after a second; it is the
  stronger check.
- `seen_across_devices` sentinel chat posts are made by the player the page belongs
  to, so they are no news to it.

## Open questions for the owner

None.

## Noticed, not fixed

- `news_read_main_event`, `prologue_claim` and `resilience` keep a 500 ms real wait
  each; `page_cache` polls every 25 ms by design. See the table.
- A `waitForTimeout` lint rule (`playwright/no-wait-for-timeout`) would keep
  new sleeps out. ESLint does not have the Playwright plugin today; not added here.

## Every site

Kind 1 is a page timer, 2 is waiting for something to appear, 3 is proving nothing happened. Counts as of 2026-12-06 after the Prettier reformat; line numbers are the old ones (before this branch).

| Spec | Old line | Waited | Kind | Replaced by | Saved |
|---|---|---|---|---|---|
| `sheet_swipe` | 67 | 300 ms | 2 appear | `animationsDone`: the sheet's slide-up has finished | 0.3 s |
| `sheet_swipe` | 79 | 300 ms | 2 appear | `animationsDone` | 0.3 s |
| `sheet_swipe` | 90 | 300 ms | 2 appear | `animationsDone` (feedback sheet's entrance) | 0.3 s |
| `sheet_swipe` | 96 | 300 ms | 3 nothing | `animationsDone`: a claimed drag would be springing back or leaving, so once nothing is animating the sheet is where it will stay | 0.3 s |
| `sheet_swipe` | 120 | 300 ms | 2 appear | `animationsDone` | 0.3 s |
| `sheet_swipe` | 179 | 300 ms | 2 appear | `animationsDone` | 0.3 s |
| `sheet_swipe` | 192 | 300 ms | 2 appear | `animationsDone` | 0.3 s |
| `sheet_swipe` | 195 | 300 ms | 3 nothing | `animationsDone`, as at 96 | 0.3 s |
| `sheet_swipe` | 213 | 300 ms | 2 appear | `animationsDone` | 0.3 s |
| `chat` | 763 | 3000 ms | 1 timer | fake clock: `runFor` past the 2 s read-report wait, then no `PUT /read-marker` was made | 3.0 s |
| `chat` | 768 | 3000 ms | 1 timer | same, after switching tab | 3.0 s |
| `chat` | 1355 | 650 / 650 / 150 ms (the hold in `longPressOn`, three calls) | 1 timer | fake clock: `runFor(holdMs)` runs the 500 ms long-press timer | 1.45 s |
| `chat` | 1489 | 650 ms | 1 timer | fake clock: `runFor(650)` | 0.65 s |
| `chat` | 1493 | 600 ms | 1 timer | fake clock: `runFor(600)` past the 400 ms after which a swallowed tap is forgotten | 0.6 s |
| `chat` | 1540 | 3500 ms | 1 timer | fake clock: `runFor` past the read-report wait, no report counted, server marker unchanged | 3.5 s |
| `chat` | 1607 | 4000 ms | 1 timer | fake clock: `runFor(4000)`, no report counted | 4.0 s |
| `chat` | 1632 | 3000 ms | 1 timer | fake clock, after waiting for the wheel to have scrolled the feed | 3.0 s |
| `chat` | 1650 | 3000 ms | 1 timer | fake clock | 3.0 s |
| `seen_across_devices` | 135 | 1500 ms | 3 nothing | `serverHasCaughtUp`: the server says something later (a chat post) and the test waits for it on the phone's socket | 1.5 s |
| `seen_across_devices` | 155 | 2100 ms | 1 timer | fake clock on the phone: `fastForward(2100)` past ws.ts's 2 s gap between foreground reads (it is measured with `Date.now()`) | 2.1 s |
| `seen_across_devices` | 241 | 1500 ms | 3 nothing | `serverHasCaughtUp` | 1.5 s |
| `seen_across_devices` | 281 | 1500 ms | 2 appear | wait until the phone's socket has received "second" | 1.5 s |
| `seen_across_devices` | 283 | 1500 ms | 3 nothing | wait for the `/seen` answer, then `afterTwoFrames`, then the dot is still there | 1.5 s |
| `seen_across_devices` | 314 | 1500 ms | 3 nothing | `afterTwoFrames`: the page decides inside the event and would request there and then | 1.5 s |
| `seen_across_devices` | 322 | 2100 ms | 1 timer | fake clock `fastForward(2100)` | 2.1 s |
| `seen_across_devices` | 355 | 2100 ms | 1 timer | fake clock `fastForward(2100)` | 2.1 s |
| `connection_notice` | 126 | 2000 ms | 1 timer | fake clock `runFor(2000)`, then wait for the first retry to be refused | 2.0 s |
| `connection_notice` | 140 | 500 ms | 3 nothing | no socket is open, so no broadcast can arrive: `openSockets === 0` | 0.5 s |
| `connection_notice` | 164 | 7500 ms | 1 timer | fake clock past the 6 s threshold, after the game moving on proves the resync landed | 7.5 s |
| `connection_notice` | 210 | 1000 ms | 3 nothing | count the sockets the page made: one new one for five taps (they all connect inside the tap) | 1.0 s |
| `connection_notice` | 240 | 1500 ms | 3 nothing | wait for the socket ws.ts closes when a resync fails, then the notice is still up | 1.5 s |
| `connection_notice` | 322 | 7000 ms | 1 timer | fake clock `runFor(31 s)`, and no new socket was attempted | 7.0 s |
| `rankings_sheet` | 60 | 150 ms per poll round | 2 appear | `animationsDone` | ~0.3 s |
| `rankings_sheet` | 233 | 1500 ms | 3 nothing | `serverHasCaughtUp` | 1.5 s |
| `rankings_sheet` | 300 | 1500 ms inside a route | 2 (a held answer) | the held `/state` is released by the test once the sheet is open | 1.5 s |
| `rankings_sheet` | 315 | 600 ms | 2 appear | wait for the `PUT /seen/rankings` the page must make | 0.6 s |
| `spread_rumors_secret_draft` | 52 | 800 ms | 1 timer | fake clock `runFor(200)` past the 150 ms draft debounce; the next assertion waits for carol | 0.8 s |
| `spread_rumors_secret_draft` | 63 | 800 ms | 1 timer | fake clock `runFor(200)` | 0.8 s |
| `spread_rumors_secret_draft` | 68 | 800 ms | 3 nothing | none: carol's socket is in order and the unticking draft has reached her | 0.8 s |
| `clandestinely_liaise_secret_text` | 94 | 800 ms | 1 timer + 3 | fake clock `runFor(200)`; the checks wait until bob and carol have heard the pick, which came after any draft | 0.8 s |
| `clandestinely_liaise_secret_text` | 114 | 800 ms | 1 timer + 3 | same for bob's box | 0.8 s |
| `clandestinely_liaise_secret_text` | 187 | 500 ms | 2 appear | `afterTwoFrames` after the refetch's answer (nothing on her screen shows bob's pick) | 0.5 s |
| `tones_dot` | 179 | 500 ms | 3 nothing | `afterTwoFrames`: the broadcast was 600 ms old already (the test holds her answer that long) | 0.5 s |
| `tone_coalescing` | 86 | 2000 ms | 3 nothing | wait for both echoes of the two writes on the socket, then `afterTwoFrames` | ~1.3 s |
| `asset_new_dot` (not in the 44) | 110 | 1200 ms | 2 appear | wait for the `GET /seen/assets` the page makes about 300 ms after the secret's event, then `afterTwoFrames` | 1.2 s |
| `make_war` (not in the 44) | 968 | 500 ms | 3 nothing | `afterTwoFrames`: the band reappearing says the list landed | 0.5 s |
| `spread_rumors_open_blank` (not in the 44) | 36 | 600 ms | 2 appear | removed: the next assertion waits up to 10 s for carol's line | 0.6 s |
| `news_read_main_event` (not in the 44) | 49 | 500 ms | 3 nothing | **kept**: no signal says the page has finished everything it would ask for | 0 |
| `page_cache` (not in the 44) | 63 | 25 ms | measurement | **kept**: the polling step inside a real-time "quiet for QUIET_MS" detector, which is the thing being measured | 0 |
| `prologue_claim` (not in the 44) | 108 | 500 ms | 3 nothing | **kept**: the stray refetch would come from a 300 ms debounce in the page; a clock plus a sentinel would work but touches two pages for half a second | 0 |
| `resilience` (not in the 44) | 87 | 500 ms | 3 nothing | **kept**: bob is offline through `setOffline`, which leaves no socket to count and nothing to wait for | 0 |
