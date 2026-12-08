---
title: "Tones: each player keeps their own setting, and others can only raise a tile"
order: 95
---

From the Shared tones design board (rulings in the private files: RULINGS "Lobby and table
setup", DECISIONS "Shared tones"). Build from the canvas's page p3: `TN3-00` (the sheet) and
`TN3-01` (what a tap does). Playtesters didn't realise the tiles are shared, and wiped each
other's choices by tapping through the cycle.

## The rule

- Each player keeps **their own setting** for each topic. The tile shows the **strictest** of
  them, in the order No opinion < Include < Avoid detail < Never.
- Everyone else's strictest setting is your **floor**. You can raise a tile above it and come
  back down to it, never below. Only the player who raised a tile can lower it.
- Unchanged: tones lock when the Main Event begins, no topic can be added after that, and **no
  one is told who set what**.

## What a write stores

- A player may store **any** setting for themselves, and the server refuses none for being
  low. The tile is the maximum, so a setting at or under the floor can't lower it. "Only the
  raiser can lower" therefore holds by construction, and a refusal would only add an error
  path, which would show the sheet's red error text: the board's only feedback is the wiggle,
  never a sentence. The existing refusal once tones lock (409) stays.
- **Coming back down to the floor clears your own setting** (stores No opinion). It never
  copies the floor's level into your row. Otherwise you'd quietly hold a level you never chose,
  and the tile would stay up after the other player lowers theirs.

## Server

- **Storage.** A new table of per-player settings (topic, player, status). `tone_topics.status`
  stays, and now means the **tile's status**: the stored maximum, kept in step on every write.
  So the locked list, the Tones count (`+page.svelte:421`, read by the Chat header, the lobby and
  the prologue rows), scene ideas (`handler/scene_ideas.go:156`, Include only) and the dot all
  keep reading `status` unchanged. A setting under a stricter one isn't the tile, so an Include
  under someone's Never stops being a scene idea.
- **One write, one transaction, in this order:** (1) lock the topic's row with
  `SELECT … FROM tone_topics WHERE id = $1 AND game_id = $2 FOR NO KEY UPDATE`, together with
  the phase gate; (2) upsert the caller's own row; (3) recompute the maximum over every
  player's row; (4) if it differs from `status`, store it and draw
  a new `rev`. The lock makes two players' writes to one topic take turns, so neither misses
  the other's row when it recomputes. `FOR NO KEY UPDATE`, not `FOR UPDATE`: an insert into the
  new table takes a key-share lock on its `tone_topics` row for the foreign key, and
  `FOR UPDATE` would block those inserts from other transactions (seeding, the migration, a
  future path that skips step 1). Updating `status` and `rev` touches no key column, so the
  lock stays as it is.
- **`rev`** (the blue dot on the Tones row) moves only when the tile's status changes, as
  today (`db/queries/tone_topics.sql:39-40`). The migration leaves every `rev` as it is, or every
  player's dot lights on deploy.
- **A player's view of a topic** is exactly three values: the tile's `status`, their own
  setting, and their floor (the maximum of everyone else's settings). Send
  nothing beyond those. At a two-player table the floor *is* the other player's setting: that is
  inherent to the ruling and accepted. A per-level count, a list of settings or a player id is
  never sent. Both places that return topics give this per-viewer view: `ListToneTopics`
  (`handler/tone.go:46`) and the game-state bundle (`handler/phases.go:320` and `:429`,
  `result["tone_topics"]`), which the page loads on open and on reconnect (`+page.svelte:1144`).
  Today both return raw rows to every viewer.
- **Keeping floors fresh.** A write can move someone else's floor without changing the tile.
  For example, A holds Never and B goes from No opinion to Include: the tile stays Never, but
  A's floor becomes Include. So `tone.updated` goes out on **every write that changes the
  caller's own setting**, not only on tile changes. It stays anonymous, with the same fields
  (topic id, topic, tile `status`, `rev`), and each client then fetches its own view of that
  topic. The hub only broadcasts (`hub/hub.go:255`, `:270`; there's no per-player send). This
  tells the table that someone touched topic X, though not who or to what: accepted. A write
  that changes nothing (same setting) sends nothing.
- **Games already in the lobby or prologue** have a `status` with no player. The migration
  copies each set tone into **every seated player's own setting** in that game: one
  `INSERT … SELECT`, no extra column and no special case in the write. So no one player can
  lower it alone, and it drops only once every player who held a copy has come back down.
  The owner's call (2026-12-07): keep old tones as a floor if it's cheap, and skip it if it
  needs real engineering. Being able to lower them is today's behaviour, so nothing gets worse.
  If this turns out not to be cheap, migrate nothing instead: old tones then stay lowerable
  until someone touches them, and say so in the PR. Locked games show only the tile, which
  doesn't change.
- **The deploy.** A tab left open on old code keeps working, because `status` still means the
  tile in the GET, the state and the broadcast. An old tab computes its next tap from the tile
  and sends it as its own setting, which is harmless now that nothing is refused. For a moment
  during the switch the old server may still write `tone_topics.status` directly, skipping the
  per-player rows. The next new write recomputes the tile, and can lower it back. Accepted: it
  lasts seconds, in a phase where tones are still open.

## Client

- **The tap** (`#lib/toneWrites`: `TONE_CYCLE`, `nextToneStatus` at :29-33, the tap at
  :102): it steps through your own levels from the floor up, and from the top it wraps back to
  the floor, which clears your own setting. With no floor it's today's full cycle. When the floor
  is Never, nothing is higher: no write, the tile wiggles and the key's line lights for a moment;
  under reduced motion it only lights.
- **The optimistic paint** sets your own setting, then the tile to max(own, floor). Today it
  paints the written status as the tile (`+page.svelte:1473`), and the tap reads the tile as
  `current` (`+page.svelte:1488`); both change.
- **The echo filter** (`acceptToneEcho`, `toneWrites.ts:80-92`) recognises this client's own
  echoes by comparing the broadcast's status with the statuses it sent. The broadcast now
  carries the tile, not your own setting, so record the **tile statuses you painted** instead.
  Otherwise every write under a floor looks foreign. The guarantees `tone_coalescing.spec.ts`
  pins still hold: one write in flight per topic, the last tap wins, no replayed steps.
- **The refetch, and its race.** A foreign `tone.updated` now also means "fetch your view of
  this topic": refetch `ListToneTopics` and replace only that topic (no per-topic GET exists;
  one write per burst of taps keeps this cheap). It must never repaint over your own taps:
  1. **The writer never fetches for its own write.** The `PUT` returns the writer's own view
     (tile, own setting, floor), and the client takes it from there.
  2. **No fetch while that topic has a write in flight.** Mark it as having seen a foreign echo
     (`sawForeignEcho`), and the existing refetch at the end of the episode
     (`toneWrites.ts:143`) catches up once the write settles.
  3. **Drop a stale answer.** Count writes per topic. A fetch's response for a topic whose write
     began after the fetch was sent is thrown away.

  `ws-handlers.ts:182` applies an echo without checking its `rev` against the one already held;
  with the topic lock, `rev`s come in order, so the fix can ignore a stale echo.
- **The floor arrow** shows when **you can't lower the tile**: the floor isn't No opinion and
  equals the tile's status. Your own Never over someone's Avoid detail has no arrow ("Gore" on
  `TN3-00`); someone's Never, with or without your own Never too, has one. Draw it in the tile's
  top corner, in white, about 16px, as an SVG stroke on a 24×24 view box:
  `M12 17V6 M7.5 10.5L12 6l4.5 4.5 M6 20.5h12`. Leave room for it: on the board, long names
  ("Homophobia", "Distressing medical practices") touch it.
- **The key** gains a line under the swatches: the arrow on a grey chip and "Someone raised it ·
  you can only raise further". The swatches are joined by ›. The lede is unchanged.
- Rewrite the header comment at `TonesSheet.svelte:20-26`. It calls "no player column" the
  load-bearing reason no one is told who set a tone, which the new table makes false; the
  anonymity now rests on the per-viewer view above.
- Before naming the mark's class, check it against the house marks and `docs/STYLE_GUIDE.md`:
  shared CSS class names are global. Consider adding it to `/dev/styleguide`.

## Verify

- Integration tests: raising someone else's tile; coming back down to the floor clears your own
  setting and leaves the tile at the floor; a setting under the floor is stored and doesn't
  lower the tile; two players writing one topic at once, the tile and `rev` right after both;
  a write hidden under a higher setting broadcasts without moving `rev`; the per-viewer view in
  both `ListToneTopics` and the state bundle carries no other player's setting beyond the floor
  (extend the anonymity test at `handler/tones_seen_integration_test.go:243`); a game migrated
  mid-setup, where an old tone shows the arrow to every player and drops only when all of them
  come back down.
- Unit tests: the tap's next level (no floor, a floor, a floor of Never), the optimistic paint,
  and the reworked echo filter.
- Both e2e tone specs (`tone_coalescing.spec.ts`, `tones_dot.spec.ts`) pass against the worktree.
- 375px screenshots as two players at one table (separate browser contexts), before and after,
  matching `TN3-00` and `TN3-01`: each player's sheet, a tap on someone else's tile, and the
  wiggle with the lit key line.
