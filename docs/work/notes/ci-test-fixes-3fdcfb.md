# Three red tests on main: two stale or racy specs, one racy test helper

All three were test bugs. No product code changed.

## What changed and why

1. **`TestHostFestivity_FailedEndEventAnnouncesNothing` (flaky, CI run 47047282774).**
   `connectTableWS` returned as soon as `websocket.Dial` did. Dial returns when the
   handshake is answered; the server registers the client with the hub only after
   `websocket.Accept` returns. A marker broadcast in that gap goes to a hub with no
   clients and is lost, so `typesUntilMarker` waited its full 10s: `no marker after []`.
   The helper now waits for the `presence.snapshot` the hub pushes the moment it
   registers the client (`hub.run`, the `register` case) before it returns. The fix is
   in the shared helper, so the sibling test in the file is covered too.
2. **`checkbox.spec.ts` "keep it secret" (nightly 47057059126): stale spec.** Since #254 a
   watcher's preparation view is the preparer's own form drawn inert, so bob sees
   `Hide the rumor under` (alice's words), the same asset cards and the ticked,
   disabled box. The old watcher-only line `Hidden under:` no longer exists anywhere
   in `frontend/src`. The spec now asserts what alice's screen shows and that the old
   line is gone. (Test title: "mirror" → "copy".)
3. **`main_character_give_away.spec.ts:34` (nightly): racy spec, not a product bug.**
   Drafts are relayed live and kept nowhere (DECISIONS, "Saving live drafts for late
   watchers", owner 2026-12-02; the `prep-mirror-duel-war` note says the same). The
   preparer's draft goes out 150ms after her last pick (debounced in the prep form).
   The spec loaded bob's page *after* alice picked, so it passed only when bob's socket
   happened to connect inside that window. On a slow CI runner it did not, and bob saw
   the plan list with no copy at all (the failure's page snapshot shows exactly that).
   Both preparation tests in that file now open the watcher's page before alice picks,
   as `prep_copy.spec.ts` already does. The second test (carol) had the same shape and
   passed by luck, so it got the same change.

## How it was verified

All against this worktree's own server and a private database.

- Test 1, **red then green:** with a temporary 300ms sleep injected in `handler/ws.go`
  between `Accept` and `Register`, the unfixed test failed with the CI's exact message
  (`:103: no marker after []`). With the helper fix and the sleep still in, both tests
  that use the helper passed 50 runs each (`-count=50`). The sleep was then removed
  (`ws.go` is untouched in the diff).
- Test 2: failed deterministically against `eff991d5` (the nightly's commit) and against
  current `main`; passes after the change.
- Test 3: current code failed 1 run in 12 locally; with a 1s pause added before bob loads
  it failed 5 of 5, which pins the cause. After the change 45 of 45 runs passed (15×
  the three specs in the file). It also passed on `eff991d5` 12 of 12 locally, so the
  nightly failure was timing, not a regression between #260 and now.
- Full Playwright suite against my server: 316 of 317 passed with no retries. The one
  failure, `chronicle_histories.spec.ts:397`, passed 4 of 4 when rerun alone on both this
  build and the nightly's, and touches none of these files: a load flake, not diagnosed.
- `make check-fast` and the full `make test-integration` passed (private database).
- Not run: CI itself, and the nightly (it needs a push to `main`).

## Behaviour changes to look at before merging

None. Tests only.

## Open questions for the owner

None. The decision that a late watcher sees no draft is already the owner's
(DECISIONS, deferred designs), and the specs now respect it.

## Noticed, not fixed

- The nightly log also shows `fixtures.spec.ts:166` "a failed send restores the text …"
  marked failed once at 07:24 and absent from the final failure list, so it passed on
  retry. A one-off flake worth watching; no diagnosis done.
- `chronicle_histories.spec.ts:397` ("mar: a depleted artifact is gone …") failed once in a
  full local run and not on rerun (see above).
- A watcher who reloads mid-preparation sees no copy until the preparer's next edit
  (deliberate, see above). If playtesters ask for it, the deferred design is the fix.
