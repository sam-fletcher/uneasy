<!-- RevealedFaces.svelte
  The faces of a finished simultaneous reveal, one line each: the player's name, in their
  colour, and their die: a numbered tile edged in their colour. A 0 is not a die (the parting's
  "Part ways", owner 2026-12-05): it shows the words "parted ways" and no tile. A read-only
  list, not a choice input. Its own component so
  a render test can reach it: SimultaneousRevealInput loads its reveal after it mounts.
-->
<script lang="ts">
	import type { Player } from '#lib/api/index.js';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import DieTile from './shared/DieTile.svelte';
	import { playerColorByID } from '#lib/players/playerColor.js';
	import { playerName } from './shared';

	let {
		players,
		participants,
		entries,
	}: {
		players: Player[];
		/** The seats, and whose name each shows (the preparer's seat shows its stand-in). */
		participants: { player_id: number; name_id: number }[];
		/** A reveal's entries, keyed by seat. */
		entries: { player_id: number; face: number | null }[];
	} = $props();

	/** The player whose name a seat shows. */
	const nameIDFor = (seat: number) => participants.find((p) => p.player_id === seat)?.name_id ?? seat;
	/** The wire value for "revealed no die". */
	const PART_WAYS = 0;
</script>

<ul class="reveal-list">
	{#each entries as entry (entry.player_id)}
		{const nameID = $derived(nameIDFor(entry.player_id))}
		<li>
			<span>
				<PlayerName {players} id={nameID} />: {#if entry.face === PART_WAYS}parted ways{/if}
			</span>
			{#if entry.face !== PART_WAYS}
				<DieTile
					face={entry.face}
					color={playerColorByID(nameID, players)}
					label="{playerName(players, nameID)}'s die"
				/>
			{/if}
		</li>
	{/each}
</ul>

<style>
	.reveal-list {
		list-style: none;
		padding: 0;
		margin: 0;
		font-size: var(--text-small);
		color: var(--color-text-secondary);
		line-height: 1.4;
	}
	.reveal-list li {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		margin-bottom: var(--space-2);
	}
</style>
