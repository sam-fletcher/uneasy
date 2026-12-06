<!--
  OwnerLine.svelte — "Owned by <player>", the owner in their colour. The line under an asset
  card that says whose it is (CardPicker's `showOwner`, the Shake-Up spend card). `verb`
  swaps the words ("held by"). A component, not a string, because the name is a component.
-->
<script lang="ts">
	import type { Player } from '#lib/api/index.js';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';

	let { players, id, verb = 'Owned by' }: { players: Player[]; id: number | null; verb?: string } = $props();
</script>

{verb}
<PlayerName {players} {id} />
