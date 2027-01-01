<!-- MakeWar/WarStatus.svelte
  What comes last on a war step, after what you do now and "Still to pay": whose surrender
  claim the table is waiting on, and the way in for a player who is not in the war. The sides
  are drawn at the top of the step (WarOpening).

  A player outside the war chooses in two moves, like aid or
  interfere in a roll. A chip picks one of "Join otto", "Join Wren" or "Stay
  out", the pick's cost appears under the chips, and the main button, labelled
  with what it will do ("Join otto’s side"), commits it. Nothing is sent by the
  chip, so the cost is always read before the join call is made. The chips use
  no meaning colour and the cost is ordinary secondary text.

  A war under way is joined only in the cost of battle, and joining there is
  paying it: under the pick is a payment against each opponent, built with
  BattleCostForm (the cost step's own picker), and the one button joins and pays
  (owner, 2026-11-30: DECISIONS "Screen anatomy", Out-of-turn actions). At any
  other time the two Join chips are faint and a line names the row it can be done.
  In the delay vote, joining is free and has no payment.

  "Stay out" is a note and sends nothing: the server doesn't know about it and
  the delay vote doesn't wait on it. It stays live, since the war can be joined
  while it lasts: after it the chips remain with "Stay out" picked, and picking
  a side starts a join as usual.
  The way in itself is `WarJoin`, drawn here for a player outside the war and, inside a watcher's copy,
  below it as the viewer's own optional move (MakeWarPanel).
-->
<script lang="ts">
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import type { Asset, Plan, Player, WarStateResponse } from '#lib/api/index.js';
	import WarJoin from './WarJoin.svelte';

	let {
		war,
		plan,
		players,
		assets = [],
		currentPlayerID = null,
		amParticipant,
		begun,
		waitsOnSpoils = false,
		settledInPlay = false,
		onChanged,
		rereadWar,
		setError,
	}: {
		war: WarStateResponse;
		plan: Plan;
		players: Player[];
		/** The viewer's assets are what a joiner pays with. */
		assets?: Asset[];
		currentPlayerID?: number | null;
		amParticipant: boolean;
		/** The war has a row: its delay vote is over, so it is joined only in the cost of battle. */
		begun: boolean;
		/** Spoils are still to be taken, in this war or another: the join line says so. */
		waitsOnSpoils?: boolean;
		/** In a war's sheet while the play area is settling this war's cost: the way in
		 *  is there, and the sheet's pointer line says so. */
		settledInPlay?: boolean;
		onChanged: () => Promise<void> | void;
		/** Reads the war and the assets again, after a move refused for what was sent (a 400). */
		rereadWar: () => void;
		setError: (msg: string) => void;
	} = $props();

	// A surrender's claims keep the row gated after the war has ended. The
	// claimant sees their own form (SurrenderClaims); everyone else sees whose
	// choice the table is waiting on.
	const othersClaims = $derived(
		war.status === 'ended' ? war.open_claims.filter((c) => c.claimant_id !== currentPlayerID) : [],
	);

	// A player outside the war is offered the way in (WarJoin), except in a war's sheet while the play
	// area is settling its cost, where the way in is.
	const showChoices = $derived(!amParticipant && war.status === 'active' && !(settledInPlay && war.join_open));
</script>

<!-- No wrapper around the two: each is a part of the step, and with neither there is nothing
     to draw, so the step's gap isn't spent on an empty box. -->
{#if othersClaims.length > 0}
	<div class="choosing">
		{#each othersClaims as c (c.id)}
			<p class="choosing-line">
				<PlayerName {players} id={c.claimant_id} /> is choosing one of
				<PlayerName {players} id={c.surrendered_id} />'s assets to take.
			</p>
		{/each}
	</div>
{/if}

{#if showChoices}
	<WarJoin
		{war}
		{plan}
		{players}
		{assets}
		{currentPlayerID}
		{begun}
		{waitsOnSpoils}
		{onChanged}
		{rereadWar}
		{setError}
	/>
{/if}

<style>
	.choosing {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}
	.choosing-line {
		margin: 0;
		font-size: var(--text-small);
		color: var(--color-text-secondary);
	}
</style>
