<!-- Decree/CouncilRoster.svelte
  The council, visible to every viewer: who sits on it (and who signs) and who declined.
-->
<script lang="ts">
	import PlayerNames from '#lib/components/shared/PlayerNames.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import AssetName from '#lib/components/shared/AssetName.svelte';
	import type { PlanContext } from '../types';
	import type { DecreeScene } from './shared';

	let { ctx, scene }: { ctx: PlanContext; scene: DecreeScene } = $props();

	const players = $derived(ctx.players);

	// The asset a joiner leveraged, if there is one to name. Looked up by id in the table's assets, so it
	// shows the asset's name now (a rename since the join shows). An asset that is no longer in that list
	// (destroyed since) leaves the line as it is for a member who leveraged nothing: nothing is named
	// rather than a "?". Auto-seated members and legacy joiners have no entry at all.
	function leveragedAssetID(pid: number): number | null {
		const id = scene.councilAssetByPlayer.get(pid);
		return id != null && ctx.assets.some((a) => a.id === id) ? id : null;
	}
</script>

<div class="decree-title-block">
	<p class="choices-header">The council</p>
	{#if scene.council.length === 0}
		<p class="choices-note muted">Something has gone wrong; try refreshing the page.</p>
	{:else}
		<ul class="council-list">
			{#each scene.council as pid (pid)}
				<li>
					<PlayerName {players} id={pid} />{#if pid === scene.signatoryID}{' '}· signatory{/if}{#if leveragedAssetID(pid) != null}{' '}·
						leveraged <AssetName assets={ctx.assets} id={leveragedAssetID(pid)} />{/if}
				</li>
			{/each}
		</ul>
	{/if}
	{#if scene.declined.length > 0}
		<p class="choices-note muted">
			Declined: <PlayerNames {players} ids={scene.declined} />
		</p>
	{/if}
</div>

<style>
	/* The council, one member per line. Plain text: nothing here is pressed. */
	.council-list {
		margin: 0;
		padding-left: var(--space-4);
		font-size: var(--text-small);
		color: var(--color-text-secondary);
	}
</style>
