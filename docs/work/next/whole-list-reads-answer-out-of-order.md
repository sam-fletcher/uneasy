---
title: "Guard the lists that come in the page's one game-state read against answering out of order"
order: 322
---

The roll footer's one missed line came from `assets`, and the same shape was then
closed for the page's other whole-list reads (`lib/listReads.ts`: assets, visible
secrets, banked dice, plan tokens, the public record's rows): a list is replaced
wholesale from an HTTP read while something else changes it entry by entry, and a
read the server answered before a change can land after it. One group is left,
and it is the one that needs a measurement first.

**Laws, rumors, treaties, truths, players and the game** come in one `getGameState`
read in `loadGameState`, and events patch each of them (`law.*`, `rumor.*`,
`treaty.agreed`, `truth.declared`, `player.joined`, `phase.changed`...). Assigned as
they stand, an older read puts an entry back as it was. Before choosing a fix:

- Count the writers of each list (every `ctx.laws =`, `ctx.rumors =`, `ctx.treaties =`,
  `ctx.truths =`, `ctx.players =`, `ctx.game =` in `ws-handlers.ts`, and any child that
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

Not in scope: the Prologue's own asset read in `PrologueView.svelte`
(`onClaimSubmitted`), which only runs against a server that predates the claim reply
carrying its cards.
