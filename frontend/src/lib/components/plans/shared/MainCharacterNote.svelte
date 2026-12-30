<!-- plans/shared/MainCharacterNote.svelte
  The line under a picker's button when the peer chosen is a main character (ruled 2026-12-02).
  A plan may give away or trade a main character, as the book allows, and the replacement gate
  handles the loss once the plan ends; this line says so before the button is pressed.

  It is a fact about whose the peer is (design principle 10): "your" to its owner on their own
  screen, and the owner's name to anyone else and in every watcher's copy. Renders nothing for an
  ordinary peer, or while no peer is chosen, so a panel can pass the chosen asset straight in.
-->
<script lang="ts">
	import AssetName from '#lib/components/shared/AssetName.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import { useReader } from '#lib/plans/screenPlayerContext.js';
	import type { Asset, Player } from '#lib/api/index.js';

	let {
		asset,
		players,
	}: {
		/** The peer the picker has chosen, or nothing. */
		asset: Pick<Asset, 'id' | 'name' | 'owner_id' | 'is_main_character'> | null | undefined;
		players: Player[];
	} = $props();

	const readerID = useReader();
	const mine = $derived(asset != null && asset.owner_id === readerID());
</script>

{#if asset?.is_main_character}
	<p class="main-character-note" role="note">
		<AssetName name={asset.name} id={asset.id} /> is {#if mine}your{:else}<PlayerName
				{players}
				id={asset.owner_id}
			/>'s{/if} main character:
		{mine ? "you'll" : "they'll"} choose a new one once this plan ends.
	</p>
{/if}

<style>
	.main-character-note {
		margin: 0;
		font-size: var(--text-small);
		line-height: 1.35;
		color: var(--color-text-secondary);
	}
</style>
