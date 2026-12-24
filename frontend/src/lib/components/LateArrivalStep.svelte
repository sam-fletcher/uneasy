<!-- LateArrivalStep.svelte
  A newcomer Make Introductions' mar delayed, on the row they turn up: their player gives them a first
  marginalia, and they join the court. It is a step of the row, not of a plan (owner, 2026-12-23;
  RULINGS, Make Introductions): no plan's card is round it, and nothing here says "prepared" or
  "resolving". MainEventView draws it as the open step under its heading, and draws a watcher's copy of it.

  They are still a result of the introduction, so the demand on that plan may hand them to its keeper:
  the red hand sits beside the sentence, and its card reads "N/A" for the three draws that don't follow.
-->
<script lang="ts">
	import '#lib/components/shared/actionButton.css';
	import { lateArrivalArrive, type Plan, type Player, type RowLateArrival } from '#lib/api/index.js';
	import AssetCreationForm from '#lib/components/AssetCreationForm.svelte';
	import AssetName from '#lib/components/shared/AssetName.svelte';
	import DemandHandBeside from '#lib/components/plans/demand/DemandHandBeside.svelte';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import { useSavedText } from '#lib/savedText.svelte.js';

	interface Props {
		gameID: number;
		row: number;
		arrival: RowLateArrival;
		plans: Plan[];
		players: Player[];
		/** A watcher's copy of their player's screen: nothing typed is the viewer's to keep. */
		copy?: boolean;
	}

	let { gameID, row, arrival, plans, players, copy = false }: Props = $props();

	const origin = $derived(plans.find((p) => p.id === arrival.origin_plan_id) ?? null);

	// Kept under the row and the arrival, never the introduction: that plan is over, and what is saved
	// for a finished plan is dropped (savedText's isPast).
	const marginalia = useSavedText(() => (copy ? null : `row:${row}:arrival:${arrival.id}:marginalia`));
	let busy = $state(false);
	let error = $state('');

	async function arrive() {
		const text = marginalia.value.trim();
		if (busy || !text) return;
		busy = true;
		error = '';
		try {
			const sent = marginalia.sending();
			await lateArrivalArrive(arrival.id, text);
			sent();
			// The row state that comes with the arrival takes this step away.
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not bring them to court.';
		} finally {
			busy = false;
		}
	}
</script>

{#snippet prompt()}
	<!-- Its own sentence, not the make step's "Describe each newcomer": one person is due here, rows late
	     (DECISIONS, "Assets: the creation form and one asset card"). -->
	<p class="prompt"><AssetName name={arrival.name} /> reaches court at last. Give them a marginalia.</p>
{/snippet}

<div class="late-arrival">
	{#if error}<ErrorText message={error} />{/if}
	{#if origin}
		<DemandHandBeside plan={origin} {plans} {players} gain="make_introductions/mar/delayed" secondPlace>
			{@render prompt()}
		</DemandHandBeside>
	{:else}
		{@render prompt()}
	{/if}
	<AssetCreationForm
		{gameID}
		assetType="peer"
		name={arrival.name}
		bind:marginalia={marginalia.value}
		fixedName={arrival.name}
		disabled={busy}
	/>
	<div class="actions">
		<button class="action-btn primary" onclick={arrive} disabled={busy || !marginalia.value.trim()}>
			{busy ? '…' : 'They arrive'}
		</button>
	</div>
</div>

<style>
	.late-arrival {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}
	/* The step's sentence, as a plan's (planPanel.css, .ft-prompt), whose stylesheet loads with the plan panels. */
	.prompt {
		margin: 0;
		font-size: var(--text-body);
		line-height: 1.5;
	}
	.actions {
		display: flex;
	}
</style>
