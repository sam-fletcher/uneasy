<!-- Decree/Enact.svelte
  Enactment (the preparer, or a perform_steps winner in their place; the terminal step).
  The final law text is shown above, so the actor authors the resource with full context.
  Enacting writes the law and, on a make, creates the resource asset under the name
  authored here (one transaction — the asset never exists unnamed). The plan
  auto-resolves.
-->
<script lang="ts">
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import { enactLaw, type Plan } from '#lib/api/index.js';
	import AssetCreationForm from '../../AssetCreationForm.svelte';
	import DemandHandBeside from '../demand/DemandHandBeside.svelte';
	import EndsNote from '../shared/EndsNote.svelte';
	import type { PlanContext } from '../types';
	import type { DecreeScene } from './shared';
	import { isRefusal } from '#lib/plans/stepError.js';
	import { sendingAll, useSavedPlanText } from '#lib/savedText.svelte.js';

	let {
		ctx,
		plan,
		scene,
		reportFor,
	}: {
		ctx: PlanContext;
		plan: Plan;
		scene: DecreeScene;
		/** Writes the panel's error line, for the step the request was sent from. */
		reportFor: () => (text: string) => void;
	} = $props();

	const gameID = $derived(ctx.gameID);
	const players = $derived(ctx.players);
	const currentPlayerID = $derived(ctx.currentPlayerID);
	const onPlansChanged = $derived(ctx.onPlansChanged);

	const resourceName = useSavedPlanText(
		() => ctx,
		() => `${plan.id}:enact:name`,
	);
	const resourceMarginalia = useSavedPlanText(
		() => ctx,
		() => `${plan.id}:enact:marginalia`,
	);
	let enactBusy = $state(false);
	async function submitEnact(p: Plan) {
		if (enactBusy) return;
		if (scene.isMakeEnact && (!resourceName.value.trim() || !resourceMarginalia.value.trim())) {
			reportFor()(`Name the resource ${scene.isPreparer ? 'your' : 'the'} decree creates, with one marginalia.`);
			return;
		}
		enactBusy = true;
		const report = reportFor();
		report('');
		try {
			const sent = sendingAll(resourceName, resourceMarginalia);
			await enactLaw(
				p.id,
				scene.isMakeEnact ? resourceName.value.trim() : undefined,
				scene.isMakeEnact ? [resourceMarginalia.value.trim()] : undefined,
			);
			sent();
			onPlansChanged();
		} catch (e) {
			report(e instanceof Error ? e.message : 'Could not enact the law.');
			if (isRefusal(e)) onPlansChanged();
		} finally {
			enactBusy = false;
		}
	}
</script>

<div class="plan-form">
	{#snippet prompt()}
		<p class="ft-prompt">
			{#if scene.isMakeEnact}
				The law above takes effect. Name the resource it creates for
				{#if scene.recipientID === currentPlayerID}you{:else}<PlayerName {players} id={scene.recipientID} />{/if}.
			{:else}
				The law above takes effect (no resource on a mar).
			{/if}
		</p>
	{/snippet}
	<!-- A make creates the resource for the keeper, so the step carries the demand hand; a mar creates none. -->
	{#if scene.isMakeEnact}
		<DemandHandBeside {plan} plans={ctx.plans} {players} gain="propose_decree/step/enact">
			{@render prompt()}
		</DemandHandBeside>
	{:else}
		{@render prompt()}
	{/if}
	{#if scene.isMakeEnact}
		<AssetCreationForm
			{gameID}
			assetType="resource"
			bind:name={resourceName.value}
			bind:marginalia={resourceMarginalia.value}
			disabled={enactBusy}
			forOther={scene.recipientID !== currentPlayerID}
		/>
	{/if}
	<button
		class="action-btn primary"
		onclick={() => submitEnact(plan)}
		disabled={enactBusy || (scene.isMakeEnact && (!resourceName.value.trim() || !resourceMarginalia.value.trim()))}
	>
		{enactBusy ? '…' : 'Enact the law'}
	</button>
	<EndsNote text="This is the last step: Propose Decree resolves when you enact the law." />
</div>
