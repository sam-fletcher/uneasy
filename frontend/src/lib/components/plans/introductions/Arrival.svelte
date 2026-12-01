<!-- Introductions/Arrival.svelte
  The arrival form: the crossing from draft to asset. The name arrives pre-filled from the
  pre-roll, the marginalia blank; one peer at a time, in naming order.

  It serves the make step ("add marginalia to each", the last arrival ends the plan) and,
  with `delayed`, the peer who finally turns up on their rescheduled row (a synthetic plan
  that carries one traveller). Mounted only for the actor with a peer owed.
-->
<script lang="ts">
	import AssetName from '$lib/components/shared/AssetName.svelte';
	import { introductionsArrival, type Plan } from '$lib/api';
	import AssetCreationForm from '../../AssetCreationForm.svelte';
	import type { PlanContext } from '../types';
	import type { IntroductionsScene } from './shared';

	let { ctx, plan, scene, delayed = false, error = $bindable('') }: {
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

	let arrivalName = $state('');
	let arrivalMarginalia = $state('');
	let arrivalBusy = $state(false);
	// Re-seed the form each time a different draft comes up for arrival: the
	// name arrives pre-filled from the pre-roll, the marginalia blank. The guard
	// is a plain let, not $state — an effect that reads its own writes
	// re-triggers itself and Svelte aborts the flush.
	let arrivalSeededFor: string | null = null;
	$effect(() => {
		const d = arrivingDraft;
		if (!d || arrivalSeededFor === d.id) return;
		arrivalSeededFor = d.id;
		arrivalName = d.name;
		arrivalMarginalia = '';
	});

	async function submitArrival() {
		if (arrivalBusy || !arrivingDraft) return;
		if (!arrivalName.trim() || !arrivalMarginalia.trim()) return;
		arrivalBusy = true; error = '';
		try {
			await introductionsArrival(plan.id, {
				draft_id: arrivingDraft.id,
				name: arrivalName.trim(),
				marginalia: arrivalMarginalia.trim(),
			});
			arrivalSeededFor = null;
			arrivalName = ''; arrivalMarginalia = '';
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not bring them to court.';
		} finally { arrivalBusy = false; }
	}
</script>

{#if arrivingDraft}
	<div class="plan-form">
		<p class="ft-prompt">
			{#if delayed}
				<AssetName name={arrivingDraft.name} /> has finally reached court. Describe them
				as they arrive.
			{:else}
				<AssetName name={arrivingDraft.name} /> arrives at court. Describe them —
				every newcomer needs a marginalia.
				{#if scene.arrivalsOwed > 1}<span class="muted">({scene.arrivalsOwed} left)</span>{/if}
				{#if scene.arrivalsOwed === 1}<span class="muted">The last arrival ends the plan.</span>{/if}
			{/if}
		</p>
		<AssetCreationForm
			{gameID}
			assetType="peer"
			bind:name={arrivalName}
			bind:marginalia={arrivalMarginalia}
			disabled={arrivalBusy}
			nameLabel="1 · Name"
			marginaliaLabel="2 · First marginalia"
		/>
		<div class="form-actions">
			<button class="action-btn primary" onclick={submitArrival}
				disabled={arrivalBusy || !arrivalName.trim() || !arrivalMarginalia.trim()}>
				{arrivalBusy ? '…' : (delayed ? 'They arrive' : (scene.arrivalsOwed === 1 ? 'They arrive — the plan resolves' : 'They arrive'))}
			</button>
		</div>
	</div>
{/if}
