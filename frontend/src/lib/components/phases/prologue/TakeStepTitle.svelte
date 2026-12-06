<!-- TakeStepTitle.svelte
  The title of a take step in the claim modal: "<holder>'s artifact", the holder in their
  colour. The string title (`ClaimChoiceModal`'s `steps`, also read by "Still need: …")
  can't hold a component, so the modal decides who the holder is once (`takeHolder`) and
  passes both: this draws the name when there is one, and the string title when not.
  Its own component so a render test can reach it: the modal seeds its steps in an effect.
-->
<script lang="ts">
	import type { Player } from '#lib/api/index.js';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';

	let {
		holder,
		type,
		title,
	}: {
		/** Whose asset the step takes; null when there is no one to name. */
		holder: Player | null;
		/** The track's asset word ("Artifact"), as `assetTypeLabel` gives it. */
		type: string;
		/** The step's string title, shown when there is no holder to name. */
		title: string;
	} = $props();
</script>

{#if holder}<PlayerName player={holder} />'s {type}{:else}{title}{/if}
