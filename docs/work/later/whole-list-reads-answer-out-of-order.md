---
title: "Guard the page's game-state lists and the record row merge against answering out of order"
order: 322
---

**Rare:** needs an unbuffered load (below) and another player's change at the same moment.

The roll footer's one missed line came from `assets`, and the same shape was then
closed for the page's other whole-list reads (`lib/sync/listReads.ts`: assets, visible
secrets, banked dice, plan tokens, the public record's rows, with the one limit below): a list is replaced
wholesale from an HTTP read while something else changes it entry by entry, and a
read the server answered before a change can land after it. One group is left,
and it is the one that needs a measurement first.

**Laws, rumors, treaties, truths, players and the game** come in one `getGameState`
read in `loadGameState`, and events patch each of them (`law.*`, `rumor.*`,
`treaty.agreed`, `truth.declared`, `player.joined`, `phase.changed`...). Assigned as
they stand, an older read puts an entry back as it was. Before choosing a fix:

- Count the writers of each list (every `ctx.laws =`, `ctx.rumors =`, `ctx.treaties =`,
  `ctx.truths =`, `ctx.players =`, `ctx.game =` under the table page's `ws/` folder, and any child that
  writes one through a binding), and say which ones replace an entry and which only add.
- `game` changes often (focus, row, phase, the Shake-Up's step), and `phase.changed`
  already asks for a whole reload with `loadGameState('live')`; check which `game`
  fields a stale read could put back that the next event would not correct.
- Then give each list that can show a player something wrong the same rule as the
  others: take a ticket as the read goes out, keep the screen's copy of whatever
  changed since in the tick that assigns the answer (`createTableReads` has the list per
  key; add one per list). A list that cannot be made to show something wrong is left
  alone, and the reason written next to its read.

Build the red check the way `tests/e2e/roll_held_reads.spec.ts` does (hold the answer
with `route`, change the list over the socket or the API, release).

**A record row an event changed** keeps the screen's whole row when a load lands
(`createTableReads().recordRows`, a marked list keyed by `row_number`), so an entry or
plan only the answer has, in a row an event also touched during the read, stays missing
until the next resync, and a plan the answer updated stays old if an event touched
anything else in the row. Only the unbuffered loads are exposed: every one the page asks for with `resync()`
(a phase change, the closing, a read or move that failed). A reconnect buffers events until its load lands
(`ws.ts`). Mark the entry or plan
the event changed, not the row: key the marking by `row:entry id` and `row:plan id`, merge
the row from the two, and keep the plans' `row_order`.

Not in scope: the Prologue's own asset read in `PrologueView.svelte`
(`onClaimSubmitted`), which only runs against a server that predates the claim reply
carrying its cards.

**After #518** (`lib/sync/resyncOrder.ts`): the `game`, the players, the laws and the rest of the first round
are now written only by the newest resync to have landed, which closes this item for two resyncs out at
once. It does not cover a load on the open socket (the one a `phase.changed` starts, or one after a failed
read; the socket does not buffer events for either) meeting an event: the reviewer injected a `phase.changed` during a load outside a reconnect, and the
page kept the new step but showed "Row 3" where the row was 4. `main` puts the whole old step back, so this
is milder, but it is a mix that did not exist before. The event writes `game` (`ctx.game = { ...game, phase }`)
and the load's older `game` lands over it; `rowState` is guarded against this, `game` is not.
