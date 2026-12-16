<!-- Demand/CounterDemand.svelte
  Mar: the counter-demand. The target plan's preparer may place a free counter-demand
  against one of the demander's plans, or defer it to whichever plan they prepare next
  (see `counterTargetablePlans` in demand/shared.ts for which). Everyone else waits.
-->
<script lang="ts">
	import { isRefusal } from '#lib/plans/stepError.js';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import OptionCard from '#lib/components/shared/OptionCard.svelte';
	import { counterDemand, type Plan } from '#lib/api/index.js';
	import { PLAN_SHORT } from '../shared';
	import EndsNote from '../shared/EndsNote.svelte';
	import type { PlanContext } from '../types';
	import type { DemandScene } from './shared';

	let {
		ctx,
		plan,
		scene,
		error = $bindable(''),
	}: {
		ctx: PlanContext;
		plan: Plan;
		scene: DemandScene;
		/** The panel's error line (ResolvingCard draws it). */
		error?: string;
	} = $props();

	const players = $derived(ctx.players);
	const onPlansChanged = $derived(ctx.onPlansChanged);

	type CounterChoice = 'defer' | number;
	let tappedChoice = $state<CounterChoice | null>(null);
	let counterBusy = $state(false);
	// A tapped plan that can no longer be demanded against is no longer a choice.
	const counterChoice = $derived(
		tappedChoice === 'defer' || scene.counterTargetablePlans.some((p) => p.id === tappedChoice) ? tappedChoice : null,
	);

	function choose(choice: CounterChoice) {
		error = '';
		tappedChoice = choice;
	}

	async function submitCounter() {
		if (counterChoice == null || counterBusy) return;
		counterBusy = true;
		error = '';
		try {
			await counterDemand(plan.id, counterChoice === 'defer' ? null : counterChoice);
			tappedChoice = null;
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not place counter-demand.';
			// A refusal can mean this page missed a change to the record, so read it again.
			if (isRefusal(e)) onPlansChanged();
		} finally {
			counterBusy = false;
		}
	}
</script>

<div class="choices-section">
	{#if scene.counterPlaced}
		<p class="choices-note">Counter-demand recorded. Awaiting completion of this demand plan.</p>
	{:else if scene.amCounterTarget}
		<p class="choices-note">
			The demand was marred. You may place a free counter-demand against one of <PlayerName
				{players}
				id={plan.preparer_id}
			/>'s plans, or defer it to whichever plan they prepare next.
		</p>
		<div class="option-list">
			{#each scene.counterTargetablePlans as p (p.id)}
				<OptionCard
					title="{PLAN_SHORT[p.plan_type] ?? p.plan_type} (row {p.row_number})"
					selected={counterChoice === p.id}
					onclick={() => choose(p.id)}
				/>
			{/each}
			{#snippet deferTitle()}Defer — counter the next plan <PlayerName {players} id={plan.preparer_id} /> prepares{scene
					.counterTargetablePlans.length === 0
					? ' (no eligible plans yet)'
					: ''}{/snippet}
			<OptionCard title={deferTitle} selected={counterChoice === 'defer'} onclick={() => choose('defer')} />
		</div>
		<button class="action-btn primary" onclick={submitCounter} disabled={counterBusy || counterChoice == null}>
			{counterBusy ? '…' : 'Place counter-demand'}
		</button>
		<EndsNote text="This is the last step: Make Demands resolves when you submit." />
	{/if}
</div>
