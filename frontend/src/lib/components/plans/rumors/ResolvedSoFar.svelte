<!-- Rumors/ResolvedSoFar.svelte
  Tier-1 committed state (ADR-006): the specifics of each completed step, shown
  read-only to every viewer so a committed choice persists in the panel once its picker
  commits.

  Nothing here is hidden information. hide_source is fiction-level anonymity — the
  plan.prepared post already names the preparer, and the hide-source log entry states
  the concealment outright as dramatic irony — so listing it, and naming the sheltering
  asset, gives the table nothing it doesn't have. The Secret's *text* is never in
  resolution_data and never shown here.
-->
<script lang="ts">
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import AssetName from '#lib/components/shared/AssetName.svelte';
	import type { Plan } from '#lib/api/index.js';
	import { parseResolutionData } from '../shared';
	import type { PlanContext } from '../types';
	import type { RumorScene } from './shared';

	let {
		ctx,
		plan,
		scene,
	}: {
		ctx: PlanContext;
		plan: Plan;
		scene: RumorScene;
	} = $props();

	const assets = $derived(ctx.assets);
	const players = $derived(ctx.players);

	const srData = $derived(scene.srData);
	const brokenAssetIDs = $derived(srData.broken_asset_ids ?? []);
	const hideSourceAssetIDs = $derived(srData.hide_source_asset_ids ?? []);
	const takenAssetIDs = $derived(srData.taken_asset_ids ?? []);
	const revealedSource = $derived(
		(parseResolutionData(plan).make_mar_choices ?? []).some((c) => c.option === 'reveal_source'),
	);
	const leveragedCount = $derived(
		(parseResolutionData(plan).make_mar_choices ?? []).filter((c) => c.option === 'leverage_target').length,
	);
	const anyResolved = $derived(
		brokenAssetIDs.length > 0 ||
			hideSourceAssetIDs.length > 0 ||
			takenAssetIDs.length > 0 ||
			revealedSource ||
			leveragedCount > 0,
	);
</script>

{#if anyResolved}
	<div class="resolved-so-far">
		<p class="resolved-so-far-label">Resolved so far:</p>
		<ul class="resolved-so-far-list">
			<!-- Keyed by position: an asset can be broken more than once, so ids repeat, and the log is append-only. -->
			{#each brokenAssetIDs as id, i (i)}
				<li>Broke <AssetName {assets} {id} /></li>
			{/each}
			{#if leveragedCount > 0}
				<li>
					Leveraged <AssetName {assets} id={(scene.mar ? scene.mcAsset?.id : plan.target_asset_id) ?? 0} />
					{#if leveragedCount > 1}(×{leveragedCount}){/if}
				</li>
			{/if}
			{#each takenAssetIDs as id (id)}
				<li>Took <AssetName {assets} {id} /></li>
			{/each}
			<!-- Keyed by position: an append-only log; the server does not dedupe the ids. -->
			{#each hideSourceAssetIDs as id, i (i)}
				<li>
					Hid as the source — the secret is discoverable from
					<AssetName {assets} {id} />
				</li>
			{/each}
			{#if revealedSource}
				<li><PlayerName {players} id={scene.actorID} /> relished the rumor's glory</li>
			{/if}
		</ul>
	</div>
{/if}
