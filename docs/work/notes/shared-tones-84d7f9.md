# Shared tones: each player keeps their own setting, others can only raise

Built from `next/shared-tones-raise-only.md` (deleted in this PR), which holds the ruling's detail.
Each player keeps their own setting for each topic, the tile shows the strictest, and a tile
someone else holds above your own setting wears the floor arrow. A tie shows none (owner's ruling
in review, 2026-12-07; see "The tie rule").

## What changed and why

Playtesters didn't realise the tiles were shared and wiped each other's choices. Now a write stores
only the caller's own setting, and the tile is the maximum, so no one can lower what someone else
raised, by construction and with no refusal (the sheet has no room for an error sentence).

**Server**
- Migration `072_tone_settings`: table `tone_settings (topic_id, player_id, status)` plus a
  `tone_rank()` SQL function so the order No opinion < Include < Avoid detail < Never is written
  once. `tone_topics.status` stays and now means the tile, so the locked list, the Tones count,
  scene ideas and the dot read it unchanged. `rev` moves only when the tile moves.
- `PUT /tone/{id}` is one transaction in the item's order: lock the topic row
  (`FOR NO KEY UPDATE`, with the phase gate) → store the caller's own setting → recompute the tile
  and, if it moved, store it with a new rev. The answer is the writer's own view.
- `tone.updated` goes out on every write that changes the caller's own setting, not only on a tile
  change, with the same four anonymous fields. A write that changes nothing sends nothing.
- A viewer is sent exactly three values per topic (`status`, `own_status`, `floor_status`) by
  `ListToneTopicViews`, used by both `GET /tone` and the state bundle. Scene ideas still read the
  raw tile.
- Backfill: tones already set in a lobby or prologue game are copied into every seated player's own
  setting, in one `INSERT … SELECT`. That was cheap, so it ships. Locked games are left alone and
  `rev` is untouched, so no dot lights on deploy.

**Client**
- `toneWrites.ts`: a tap steps up from the tile and wraps to the floor, which stores No opinion;
  someone else's Never over your own setting sends nothing and tells the page to wiggle. The optimistic paint sets your own
  setting and the tile to the stricter of it and the floor. The echo filter now remembers the tiles
  it painted. A foreign `tone.updated` also fetches your view of that topic (`refreshToneTopic`),
  with the item's three rules: no fetch while a write is in flight (`sawForeignEcho` catches up at
  the episode's end), the writer takes its view from the PUT's answer, and a fetch's answer is
  dropped if a tap began after it was sent (or a newer fetch is out).
- `ws-handlers.ts` ignores an echo whose rev is below the one held.
- `FloorMark.svelte` (new, shared) is the arrow, drawn once for the tile and the key. `TonesSheet`
  gets the arrow, the key's second line (grey chip, the owner's words), › between the swatches, the
  wiggle and the lit line (reduced motion keeps the light and drops the wiggle), and the rewritten
  header comment about where the anonymity now rests.

**The tie rule** (added after review, the owner's ruling of 2026-12-07). Judged by the player's
own setting, not the tile: `wearsFloorMark` is `floor !== 'default' && rank(floor) > rank(own)`, so
two Nevers (or two Avoid details) show no arrow, and `nextToneStep(own, floor)` returns null only
when the floor is Never and your own is below it. On a tie at Never the tap wraps like any other
top: it stores No opinion, the tile stays Never, the arrow appears, and the next tap wiggles. My
first version looked only at the floor, so two Nevers locked each other for good, and so did every
Never the migration copied; the migration itself is unchanged, since a copied tone is a tie (no arrow
for anyone) that drops once every holder has tapped down. A tie at Never can't be reached by tapping
on one sheet (once the other holds Never over your No opinion your tap finds nothing higher): it
comes from the migration copy or two taps crossing on the wire.

## How it was verified

Against this worktree, on a private database and a private server (:8193):
- `make check-fast`: passes.
- `make test-integration` on the private database: see the PR's Evidence for the run. New file
  `handler/tone_raise_integration_test.go`: raising someone else's tile; coming back down clears
  your own setting; a setting under the floor is stored and leaves the tile; two players writing
  one topic at once (40 rounds); a hidden write broadcasts without moving rev; no setting beyond the
  floor in `GET /tone`, the state bundle or the PUT's answer; the migration's own `INSERT` run on a
  game set up the old way (an old tone shows the floor to every player and drops only once all have
  come down, each by the tap the client sends for a tie at Never, ending with the last holder
  alone on it and their tap taking the tile down). The old anonymity test now expects the two extra
  keys.
- Each new test was shown to bite: with the lock removed the concurrency test fails on rounds 1–2
  of every run; with the floor query counting your own row, the views test fails; with the
  broadcast only on a tile change, the hidden-write test fails. On the client, copying the floor's
  level instead of clearing, removing the write-count guard on a fetch's answer, and treating
  every echo as ours each fail a unit test.
- Vitest: `toneWrites.test.ts` (steps, paint, echo filter, refetch rules, and the tie rule: the
  arrow and the tap on two Nevers and two Avoid details, and `cycleToneStatus` walked through the
  shared-Never case end to end), `ws-handlers.test.ts`, `tonesSheet.render.test.ts` (no arrow on a
  tie). Each cut fails them: the step finding nothing higher at every top fails 8 unit tests,
  the arrow also showing on ties fails 5 (unit and render), and each fails the new e2e spec.
- e2e against :8193: `tone_coalescing.spec.ts`, `tones_dot.spec.ts` (both unchanged and green) and a
  new `tones_raise.spec.ts` (two contexts at 375px: the arrow follows another player live, a tap
  comes back to their level, a floor of Never wiggles and lights the key and sends nothing, a write
  hidden under your Never moves your floor but not the tile, and two Nevers: one player taps and
  the arrow appears, the next tap wiggles, the other taps theirs and the tile drops).
- 375px before/after screenshots as two players in separate contexts are in the PR. "Before" is the
  `main` dev server (:8090); "after" is this worktree (:8193).

Not run: a real two-device check on a phone, and a deploy against a database with games mid-setup
(the backfill is tested on a constructed one).

## Behaviour changes to look at before merging

- **The PUT now costs five round trips, not one** (begin, lock, store, recompute, commit). The
  client already keeps one write in flight per topic, so a burst is still two requests. Worth a
  glance at the Railway latency if tapping ever feels slower.
- **Include under someone's stricter setting is no longer a scene idea.** Scene ideas read the tile.
- **A long name wraps slightly narrower on every tile** (8px of side padding, from the board), so
  the arrow's corner stays clear.
- A tile's accessible name now says "Someone raised it: you can only raise further" when the arrow
  shows.
- **On a tie at Never your tap clears your own setting while the tile stays Never.** That is the
  ruling, but it can read as "nothing happened" until the arrow appears; the next tap wiggles.
- On deploy, an open tab on the old code keeps working: it sends the tile as its own setting, which
  is harmless now that nothing is refused. For seconds the old server may write the tile directly;
  the next write recomputes it.

## Open questions for the owner

None.

## Noticed, not fixed

- **A foreign write whose tile equals one this client painted, landing while this client's write is
  in flight, is read as our own echo.** If it only moved our floor (a hidden write), the floor is
  stale until the next event or a reload. The item's echo filter (tile statuses, not a nonce) can't
  tell them apart without naming the writer. Rare: both writes must reach the same topic within one
  round trip.
- **Our own echo that arrives after the PUT's answer is read as foreign** and costs one extra fetch
  of the topic list. Harmless, and it can't repaint over a tap (the count rule).
- **The reconnect reload of the state bundle replaces the whole tone list** and so can repaint over
  a tap made during the reload. Pre-existing, not part of this item.
- **The lock query selects the topic by id alone, not `id AND game_id` as the item writes it,** so a
  topic of another table still answers 403 ("does not belong to this game") as before, with its
  test, instead of 404. The lock on another table's row lasts only until the transaction rolls back.
- "Distressing med-ical practices" hyphenates mid-word on the third column at 375px. It did before
  this change too.
