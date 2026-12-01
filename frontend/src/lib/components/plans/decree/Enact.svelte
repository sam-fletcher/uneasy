<!-- Decree/Enact.svelte
  Enactment (the preparer, or a perform_steps winner in their place; the terminal step).
  The final law text is shown above, so the actor authors the resource with full context.
  Enacting writes the law and, on a make, creates the resource asset under the name
  authored here (one transaction — the asset never exists unnamed). The plan
  auto-resolves.
-->
<script lang="ts">
	import PlayerName from '$lib/components/shared/PlayerName.svelte';
	import { enactLaw, type Plan } from '$lib/api';
	import AssetCreationForm from '../../AssetCreationForm.svelte';
	import EndsNote from '../shared/EndsNote.svelte';
	import type { PlanContext } from '../types';
	import type { DecreeScene } from './shared';

	let { ctx, plan, scene, error = $bindable('') }: {
		ctx: PlanContext;
		plan: Plan;
		scene: DecreeScene;
		/** The panel's error line (ResolvingCard draws it). */
		error?: string;
	} = $props();

	const gameID = $derived(ctx.gameID);
	const players = $derived(ctx.players);
	const currentPlayerID = $derived(ctx.currentPlayerID);
	const onPlansChanged = $derived(ctx.onPlansChanged);

	let resourceName = $state('');
	let resourceMarginalia = $state('');
	let enactBusy = $state(false);
	async function submitEnact(p: Plan) {
		if (enactBusy) return;
		if (scene.isMakeEnact && (!resourceName.trim() || !resourceMarginalia.trim())) {
			error = `Name the resource ${scene.isPreparer ? 'your' : 'the'} decree creates, with one marginalia.`;
			return;
		}
		enactBusy = true; error = '';
		try {
			await enactLaw(
				p.id,
				scene.isMakeEnact ? resourceName.trim() : undefined,
				scene.isMakeEnact ? [resourceMarginalia.trim()] : undefined,
			);
			resourceName = '';
			resourceMarginalia = '';
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not enact the law.';
		} finally { enactBusy = false; }
	}
</script>

<div class="plan-form">
	<p class="ft-prompt">
		{#if scene.isMakeEnact}
			The law above takes effect. Name the resource it creates for
			{#if scene.recipientID === currentPlayerID}you{:else}<PlayerName {players} id={scene.recipientID} />{/if}.
		{:else}
			The law above takes effect (no resource on a mar).
		{/if}
	</p>
	{#if scene.isMakeEnact}
		<AssetCreationForm
			{gameID}
			assetType="resource"
			bind:name={resourceName}
			bind:marginalia={resourceMarginalia}
			disabled={enactBusy}
			nameLabel="1 · Name the resource"
			marginaliaLabel="2 · First marginalia"
		/>
	{/if}
	<button class="action-btn primary"
		onclick={() => submitEnact(plan)}
		disabled={enactBusy || (scene.isMakeEnact && (!resourceName.trim() || !resourceMarginalia.trim()))}>
		{enactBusy ? '…' : 'Enact the law'}
	</button>
	<EndsNote text="This is the last step: Propose Decree resolves when you enact the law." />
</div>
