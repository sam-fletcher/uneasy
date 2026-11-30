<!-- RevealedFaces.svelte
  The faces of a finished simultaneous reveal, one line each: the player's name, in their
  colour, and the face they gave. A read-only list, not a choice input. Its own component so
  a render test can reach it: SimultaneousRevealInput loads its reveal after it mounts.
-->
<script lang="ts">
	import type { Player } from '$lib/api';
	import PlayerName from '$lib/components/shared/PlayerName.svelte';

	let { players, participants, entries }: {
		players: Player[];
		/** The seats, and whose name each shows (the preparer's seat shows its stand-in). */
		participants: { player_id: number; name_id: number }[];
		/** A reveal's entries, keyed by seat. */
		entries: { player_id: number; face: number | null }[];
	} = $props();

	/** The player whose name a seat shows. */
	const nameIDFor = (seat: number) => participants.find(p => p.player_id === seat)?.name_id ?? seat;
</script>

<ul class="reveal-list">
	{#each entries as entry}
		<li><PlayerName {players} id={nameIDFor(entry.player_id)} />: <strong>{entry.face}</strong></li>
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
</style>
