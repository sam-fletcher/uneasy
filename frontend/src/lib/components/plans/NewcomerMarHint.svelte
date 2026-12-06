<!-- NewcomerMarHint.svelte
  The line under a Make Introductions mar's "who writes it" picker: what the chosen fate
  does. The broken arrival names the preparer, so it is markup, not a string. Its own
  component so a render test can reach it (the fate is picked in local state).
-->
<script lang="ts">
	import type { Player } from '#lib/api/index.js';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';

	let {
		outcome,
		players,
		preparerID,
	}: {
		outcome: 'other_retinue' | 'broken_arrival';
		players: Player[];
		preparerID: number;
	} = $props();
</script>

<p class="form-hint">
	{#if outcome === 'other_retinue'}
		They write the marginalia, and the newcomer joins them once they have.
	{:else}
		They write the marginalia, so the newcomer arrives but isn't who <PlayerName {players} id={preparerID} /> thought they
		were.
	{/if}
</p>
