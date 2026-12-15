---
title: "Guard the page's other whole-list reads against answering out of order"
order: 322
---

The roll footer's one missed line came from `assets` (fixed, `lib/assetReads.ts`):
the page replaces a list wholesale from an HTTP read while the socket patches it
one entry at a time, and a read the server answered before an event can land
after it. The same shape is left in the page's other lists, worst first. For
each, build the red check the way `tests/e2e/roll_held_reads.spec.ts` does (hold
the answer with `route`, change the list over the socket or the API, release),
then give it the same rule: take a ticket as the read goes out, and in the tick
that assigns the answer keep the screen's copy of whatever the socket changed
since, with the newest-started read winning (`createAssetReads` is keyed by an
asset's `id` and typed to `Asset`; make it generic when the second user arrives).
Judge the answer where it is assigned, not where it lands.

1. **Banked dice** (`bankedDice`): three writers, none ordered: `roll.leverage_added`
   and `decree.council_joined` in `ws-handlers.ts` each re-read on an event, and
   the page's resync reads them too. Two commits in quick succession send two
   overlapping reads and the older answer can land last, so a spent die reads as
   unspent. The viewer's own row of the roll's list and the grey copy of a player
   with no dice left both read it (`canAddDice`, `rollFooter.ts`). The newest-started
   read wins (`lib/latestOnly.ts` already holds the rule). Needs a player holding
   a banked die (Clandestinely Liaise's leverage partner, or a decree council seat).
   `DiceRollPanel.svelte` also writes `bankedDice` after a spend.
2. **The public record's rows** (`recordRows`): `getFullRecord` in `loadGameState`
   replaces them, while `scene.entry_created` and the plan upserts patch them. A
   resync (reconnect, tab made visible) that overlaps a new entry loses it until
   the next resync.
3. **Plan tokens** (`planTokens`): `refreshPlanTokens` (on each `plan.prepared`) and
   `refreshPlans`/`loadGameState` all replace them; two overlapping reads can land
   in either order.
3b. **Visible secrets** (`secrets`): `loadGameState` replaces them from
   `getVisibleSecrets` while events grant sight of an asset's secrets and
   `refetchSecrets` re-reads them; same two ways to land out of order.
4. **Laws, rumors, treaties, truths, players, the game** come in one `getGameState`
   read in `loadGameState`, and events patch each (`law.*`, `rumor.*`, `treaty.agreed`,
   `truth.declared`, `player.joined`, `phase.changed`...). Guarding that one read
   means counting every one of those writes, and the game's own fields change often;
   check how often a resync overlaps one before deciding between the same guard and
   a per-list merge.

Not in scope there: the Prologue's own asset read in `PrologueView.svelte`
(`onClaimSubmitted`), which only runs against a server that predates the claim
reply carrying its cards.
