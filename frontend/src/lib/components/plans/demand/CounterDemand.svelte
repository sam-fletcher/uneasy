<!-- Demand/CounterDemand.svelte
  Mar: the counter-demand. The target plan's preparer may place a free counter-demand
  against one of the demander's plans, or defer it to whichever plan they prepare next
  (see `counterTargetablePlans` in demand/shared.ts for which). Everyone else waits.
-->
<script lang="ts">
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
	let counterChoice = $state<CounterChoice | null>(null);
	let counterBusy = $state(false);

	async function submitCounter() {
		if (counterChoice == null || counterBusy) return;
		counterBusy = true;
		error = '';
		try {
			await counterDemand(plan.id, counterChoice === 'defer' ? null : counterChoice);
			counterChoice = null;
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not place counter-demand.';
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
					onclick={() => {
						counterChoice = p.id;
					}}
				/>
			{/each}
			{#snippet deferTitle()}Defer — counter the next plan <PlayerName {players} id={plan.preparer_id} /> prepares{scene
					.counterTargetablePlans.length === 0
					? ' (no eligible plans yet)'
					: ''}{/snippet}
			<OptionCard
				title={deferTitle}
				selected={counterChoice === 'defer'}
				onclick={() => {
					counterChoice = 'defer';
				}}
			/>
		</div>
		<button class="action-btn primary" onclick={submitCounter} disabled={counterBusy || counterChoice == null}>
			{counterBusy ? '…' : 'Place counter-demand'}
		</button>
		<EndsNote text="This is the last step: Make Demands resolves when you submit." />
	{/if}
</div>
