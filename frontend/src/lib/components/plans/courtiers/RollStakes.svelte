<!-- Courtiers/RollStakes.svelte
  While the roll is open: at-a-glance stakes, so players can gauge how much to leverage.
-->
<script lang="ts">
	import AssetName from '#lib/components/shared/AssetName.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import type { Plan } from '#lib/api/index.js';
	import type { PlanContext } from '../types';
	import type { CourtiersScene } from './shared';

	let {
		ctx,
		plan,
		scene,
	}: {
		ctx: PlanContext;
		plan: Plan;
		scene: CourtiersScene;
	} = $props();

	const assets = $derived(ctx.assets);
	const players = $derived(ctx.players);
</script>

<ul class="ec-stakes-list">
	<li>
		On a make: <PlayerName {players} id={scene.peerGoesTo} /> takes <AssetName {assets} id={plan.target_asset_id} />.
	</li>
	{#if scene.ftAssetID != null}
		<li>
			On a mar: <PlayerName {players} id={plan.target_player_id} /> takes <AssetName {assets} id={scene.ftAssetID} />.
		</li>
	{/if}
</ul>

<style>
	.ec-stakes-list {
		margin: 0;
		padding-left: var(--space-4);
		font-size: var(--text-small);
	}
	.ec-stakes-list li {
		margin: var(--space-1) 0;
	}
</style>
