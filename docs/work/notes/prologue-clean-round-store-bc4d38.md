# Prologue cleanup: the round has one home on the client

Branch `claude/prologue-clean-round-store-bc4d38`, stacked on `claude/prologue-rounds` (PR #414).
One of four parallel cleanups of the Prologue branch; this one is the client's round state and
the event bridge. No behaviour changes.

## What changed and why

**The round was held twice**, in the table page (`prologueRound`, for the title bar) and in
`PrologueView` (`roundState`, for its screens), kept in step by an `onRoundState` callback and a
`window` CustomEvent bridge, with two near-identical merge functions (`newerRoundState`,
`adoptRoundState`) of which only one had the "round 0 keeps the held round" rule. That one smell
caused four bugs: a title that flashed "Asset Creation" on the last claim, a title that did not
move after the claimer's own reply, an unguarded `reload()` that could roll the round back, and a
duplicate `prologueRound` declaration that turned a merged build red.

- **`lib/prologue/roundStore.svelte.ts`**: `RoundStore`, one per table, made by the page.
  `apply(incoming)` is the only way a round state gets in and carries both rules. `/state`, the
  sheets read (`PrologueView.reload`), the claim reply and the `prologue.turn_advanced` event all
  call it. It returns whether the state was taken, so `reload()` can drop the claims and cards that
  rode with a stale sheets read. The page, the title bar, the retinue's marginalia cap and
  `PrologueView` only read it (`state`, `titleRound`). `seed()` restores a cached page snapshot;
  `snapshot()` feeds the cache.
- **Two reads, one write.** `state` is the newest snapshot as sent (round 0 = no round open: the
  screens want that). `titleRound` is the round the title names: a 0 keeps the last round, so the
  title never falls back to "Asset Creation" in the gap before the ranking step. Same behaviour as
  before; before, the two reads were two copies.
- **`lib/prologue/channel.ts`**: `PrologueChannel`, one per table, with a `PrologueEvents` map from
  event name to payload type (from `model/ws.go`'s `Prologue*Payload`). `on` returns the unsubscribe;
  `emit` is typed; `relay(type, payload)` is the one place an untyped wire payload is taken on trust.
  A subscriber that throws does not stop the others (as with window listeners).
- **`lib/prologue/table.svelte.ts`**: `createPrologueTable()` bundles the two; the page creates it,
  gives it to `PrologueView` as the `prologue` prop (a default makes a private one, so component tests
  that render the view alone are unchanged) and to the WebSocket handler as `ctx.prologue`.
- **Gone:** `onRoundState`, the page's `prologueRound`, `newerRoundState`, `adoptRoundState`, the 8
  `window.addEventListener('uneasy:prologue.*')` calls and their `.detail` casts. `ws-handlers.ts`
  still updates page state before it relays, in the same order as before (round store, then channel;
  `game.prologue_ranking_step`, then channel).
- **Own echoes:** `commitSync.ignoresEcho` stays in the committed-hearts subscriber, untouched.
- **Unmount:** `PrologueView` keeps the eight unsubscribe functions and calls them in `onDestroy`.

**Rejected:** binding the round up from `PrologueView` with `$bindable`. The title bar is outside the
view and needs the round from the first paint (the table's state and the cached snapshot), before the
view has mounted; a bound value is written only once the view has run.

**The brief said "12 dispatches".** Only two sites in `ws-handlers.ts` are the Prologue's (the
`turn_advanced` case, and the closing group of seven events). The other ten `window.dispatchEvent`
sites are plan, secret, war, reveal, endgame and Shake-Up events that other components listen to; they
are a different bridge and I left them (see below).

### Review fixes (two behaviour changes the first cut had)

- **The page cache fed the screens a round the server never sent.** `snapshot()` wrote the title's
  round into `round`, so after the last claim the cache held round 3 with no claimants, and
  restoring it put round 3 into the state `PrologueView` reads. It now caches `{state, titleRound}`
  apart and `restore()` puts each in its own place; the state is exactly what the server sent.
- **`/state` moved the view's sheets gate.** The gate compared a sheets read to the store's count,
  which `/state` and turn events raise without bringing claims or hands, so a read that landed after
  `/state` was dropped whole and the view's claims stayed empty. The gate (`lib/prologue/sheetsRead.ts`,
  `takeSheetsRead`) now compares against the claims the view holds; the store keeps its own
  newest-wins for the round state. `takeClaimReply` (the claim reply into the store) lives there too,
  so the view's gate and reply handling are plain functions with their own tests.
- The ws-handlers test that asserted inside a channel handler (swallowed by `emit`) now records the
  value and asserts after the call. A source guard also pins the view's release on unmount and its use
  of both helpers.

### Two at once

`apply` orders by `claims_made`, which only grows. Whatever order two claims' events and the first
claimer's HTTP reply arrive in, the state with more claims made wins, and an equal count is taken
(the same moment again, so the result is identical). `roundStore.test.ts` runs all six orders of
{claim A's event, claim B's event, claim A's reply} and asserts the same final state; a WebSocket
event arriving before the claim's reply, or after it, is the same case. Nothing else is ordered:
`choice_claimed`'s claim/cards/slot upserts are idempotent as before.

### The deploy

Client only. No payload, route or stored shape changes: the store reads the fields the server
already sent (`round`, `claimant_ids`, `claims_made`), and the channel reads the same event names. An
old tab (old client, new server) and a new tab (new client, old server) both see the payloads they
already agree on; the new client has not changed what it sends. Confirmed by reading the diff: no Go
file, no `api/*.ts` type, no `ws.ts` event name changed.

## How it was verified

Against this branch's own code (`make build`, private database, private server on `:8194`):

- `make check-fast`: passes (the unreachable-func lines `deadcode` prints for
  `handler/prologue.go` are #414's and are advisory, see `next/deadcode-gate-is-advisory.md`).
- New vitest: `roundStore.test.ts` (round 0 keeps the held round, newer wins either way, equal count
  taken, stale event after a newer reply, the claimer's own reply moving the title, all six orders of
  two claims plus a reply, seed/snapshot restore), `channel.test.ts` (typed delivery, release,
  isolation between tables, re-entrancy, a throwing subscriber, `relay`, and a source guard against
  window events coming back), and the rewritten `ws-handlers.test.ts` blocks (the store updates before
  the channel subscriber runs; each Prologue event is relayed). The rules' old tests moved from
  `claimApply.test.ts` onto `apply`.
- Each new test bitten with `make bite` (a dozen breaks; each test fails only when its code is broken): the newer-wins guard
  (and its `<` to `<=` edge), the round-0 rule, snapshot's title round, seed's title round, unsubscribe,
  `relay`'s type check, per-event handler lookup, the ws-handler's store update, its store-before-channel
  order, its relay, and the two source guards.
- e2e against `:8194`: `prologue_screens`, `prologue_copy`, `prologue_slots`, `prologue_claim`,
  `watcher_ping_row`, `start_prologue`, `disclosure_rows`, `rankings_sheet`, `tone_coalescing`,
  `join_link`, `lobby_invite`, `main_event_seed`, `public_record`, `page_cache`, `seen_across_devices`,
  `resilience`: 62 tests, all pass.
- Before/after at 375px (the before is `claude/prologue-rounds` at 9bba9bd1, built and served on `:8193`
  against the same database): a three-player table through rounds 1, 2, 3 and the Power ranking step,
  claims by API, with a MutationObserver recording every text the title bar showed on each of the three
  screens. Both builds record exactly `Prologue · Round 1`, `Round 2`, `Round 3`, `Power ranking` and
  nothing else (no "Asset Creation") on every screen, and the screenshots are identical. All images opened
  and read.

Not verified: the pre-fix flash itself (the before build already has #414's fix, so both builds are
clean by design; the new unit tests are what guard it); the claimer's own reply moving the title is unit
tested, not seen in a slowed-down browser; a real two-device run; no Go or integration run (no Go file
changed).

## Behaviour changes to look at before merging

None intended. Two things that are slightly different in mechanism, not in what a player sees:

- `PrologueView` now reads the round store, which the page has filled from `/state` before the view
  mounts, so its first paint can know the claimants a moment before its own sheets read lands. It still
  shows its loading state until that read finishes, so nothing is drawn from it early.
- A `prologue.turn_advanced` event reaches `PrologueView` only for the no-round fallback reload; the
  round itself arrives through the store.

## Open questions for the owner

None.

## Noticed, not fixed

- Ten other `window.dispatchEvent(new CustomEvent('uneasy:…'))` sites in `ws-handlers.ts` (plan, war,
  secret, reveal, endgame, Shake-Up) and their `window.addEventListener` listeners
  (`ShakeUpView.svelte`, `ThingsWeShare.svelte`, `useWindowEvents.ts` users) are the same bridge with the
  same untyped `.detail`. The same channel pattern would fit; `ShakeUpView.svelte` is another session's
  file, so I did not start.
- `deadcode` reports `handler/prologue.go`'s `autoResolveAfterRankingEntry` and `enterPrologueRanking`
  as unreachable on this branch (Go, outside this piece).
