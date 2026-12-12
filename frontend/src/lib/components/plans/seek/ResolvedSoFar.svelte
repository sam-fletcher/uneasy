<!-- Seek/ResolvedSoFar.svelte
  Tier-1 committed state (ADR-006): the specifics of every step done so far, shown at
  full opacity to EVERY viewer so the made choices persist after a picker commits. Sits
  outside the greyed picker fieldset, like Propose Decree's live law text.
-->
<script lang="ts">
	import Quote from '#lib/components/shared/Quote.svelte';
	import AssetName from '#lib/components/shared/AssetName.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import type { PlanContext } from '../types';
	import type { SeekScene } from './shared';

	let {
		ctx,
		scene,
	}: {
		ctx: PlanContext;
		scene: SeekScene;
	} = $props();

	const players = $derived(ctx.players);
	const assetName = (id: number) => scene.assetName(id);
</script>

{#if scene.anyResolved}
	<div class="resolved-so-far">
		<p class="resolved-so-far-label">Resolved so far:</p>
		<ul class="resolved-so-far-list">
			{#each scene.makeBrokenIDs as id (id)}
				<li>Broke <AssetName name={assetName(id)} {id} /></li>
			{/each}
			<!-- Keyed by position: an append-only log; the server does not dedupe the ids. -->
			{#each scene.revealedAssetIDs as id, i (i)}
				<li>Learned the secrets of <AssetName name={assetName(id)} {id} /></li>
			{/each}
			<!-- Keyed by position: an append-only log of free text, with no id, and the same words can repeat. -->
			{#each scene.declaredTruths as t, i (i)}
				<li>Declared true: <Quote text={t} /></li>
			{/each}
			<!-- Keyed by position: an append-only log with no id. -->
			{#each scene.answeredQuestions as q, i (i)}
				<li>
					Asked <PlayerName {players} id={q.target_id} />: <Quote text={q.question} /> — answered <Quote
						text={q.answer}
					/>
				</li>
			{/each}
			{#each scene.penaltyBrokenIDs as id (id)}
				<li>Broke own resource, <AssetName name={assetName(id)} {id} /></li>
			{/each}
		</ul>
	</div>
{/if}
