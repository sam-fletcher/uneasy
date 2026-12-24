<!-- Introductions/Arrival.svelte
  The arrival form: the crossing from draft to asset. The name arrives pre-filled from the
  pre-roll, the marginalia blank; one peer at a time, in naming order.

  It serves the make step ("add marginalia to each", the last arrival ends the plan) and,
  with `delayed`, the peer who finally turns up on their rescheduled row (a synthetic plan
  that carries one traveller). Mounted only for the actor with a peer owed.
-->
<script lang="ts">
	import { introductionsArrival, type Plan } from '#lib/api/index.js';
	import AssetCreationForm from '../../AssetCreationForm.svelte';
	import DemandHandBeside from '../demand/DemandHandBeside.svelte';
	import type { PlanContext } from '../types';
	import type { IntroductionsScene } from './shared';
	import { useSavedPlanText } from '#lib/savedText.svelte.js';
	import { isRefusal } from '#lib/plans/stepError.js';

	let {
		ctx,
		plan,
		scene,
		delayed = false,
		error = $bindable(''),
	}: {
		ctx: PlanContext;
		plan: Plan;
		scene: IntroductionsScene;
		/** The delayed peer's arrival, not the make step's. */
		delayed?: boolean;
		/** The panel's error line (ResolvingCard draws it). */
		error?: string;
	} = $props();

	const gameID = $derived(ctx.gameID);
	const onPlansChanged = $derived(ctx.onPlansChanged);

	// The draft this step is about; it is mounted only while one is owed.
	const arrivingDraft = $derived(scene.arrivingDraft);

	// The name was decided at the pre-roll: it is shown, not typed, so there is nothing of it
	// to save. The marginalia is typed, and saved per arriving peer.
	const arrivalName = $derived(arrivingDraft?.name ?? '');
	const arrivalMarginalia = useSavedPlanText(
		() => ctx,
		() => (arrivingDraft ? `${plan.id}:arrival:${arrivingDraft.id}:marginalia` : null),
	);
	let arrivalBusy = $state(false);

	async function submitArrival() {
		if (arrivalBusy || !arrivingDraft) return;
		if (!arrivalName.trim() || !arrivalMarginalia.value.trim()) return;
		arrivalBusy = true;
		error = '';
		try {
			const sent = arrivalMarginalia.sending();
			await introductionsArrival(plan.id, {
				draft_id: arrivingDraft.id,
				name: arrivalName.trim(),
				marginalia: arrivalMarginalia.value.trim(),
			});
			sent();
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not bring them to court.';
			if (isRefusal(e)) onPlansChanged();
		} finally {
			arrivalBusy = false;
		}
	}
</script>

{#if arrivingDraft}
	<div class="plan-form">
		<!-- A make's peers have no pick to put the demand hand beside (they arrive by themselves), so it sits
		     on the arrival step. A delayed newcomer's step has one too: the demand on the introduction still
		     holds them (keptDemand). -->
		{#snippet prompt()}
			<p class="ft-prompt">
				<!-- The sentence is the owner's ruling for both arrivals (DECISIONS, "Assets: the
			     creation form": the name comes from the pre-roll, so the sentence drops it). The
			     count and the last-arrival note are the make step's; a delayed peer has neither. -->
				Describe each newcomer — every one needs a marginalia.
				{#if !delayed}
					{#if scene.arrivalsOwed > 1}<span class="muted">({scene.arrivalsOwed} left)</span>{/if}
					{#if scene.arrivalsOwed === 1}<span class="muted">The last arrival ends the plan.</span>{/if}
				{/if}
			</p>
		{/snippet}
		<DemandHandBeside
			{plan}
			plans={ctx.plans}
			players={ctx.players}
			gain={delayed ? 'make_introductions/mar/delayed' : 'make_introductions/make/peers_arrive'}
		>
			{@render prompt()}
		</DemandHandBeside>
		<AssetCreationForm
			{gameID}
			assetType="peer"
			name={arrivalName}
			bind:marginalia={arrivalMarginalia.value}
			fixedName={arrivingDraft.name}
			disabled={arrivalBusy}
		/>
		<div class="form-actions">
			<button
				class="action-btn primary"
				onclick={submitArrival}
				disabled={arrivalBusy || !arrivalName.trim() || !arrivalMarginalia.value.trim()}
			>
				{arrivalBusy
					? '…'
					: delayed
						? 'They arrive'
						: scene.arrivalsOwed === 1
							? 'They arrive — the plan resolves'
							: 'They arrive'}
			</button>
		</div>
	</div>
{/if}
