<!-- MakeDemandsPanel.svelte
  Prep + resolve UI for the Make Demands plan (Tier 3, Power, variable delay).

  Flow:
  - Prep: pick a target plan from the public record. The demand lands on
    the target's row, slotted in immediately before it (so it resolves
    first within the row); the picker shows that to the preparer.
  - Resolve: the demander's narration (why they want control, how they are taking it)
    → dice roll → make→draft picker (alternating between demander and
    target-plan preparer, higher power-rank picks first); mar→counter-demand
    picker visible to the target.

  Stage 4 effects (the four draft options) are *not* rendered here; they are
  rendered on the *target* plan via TargetPlanDemandOverlay. This panel only
  handles the demand plan's own resolution UI.

  This panel is the frame. Each step's UI lives in `demand/` beside the overlay: PrepForm,
  Narrate, DraftPicker, CounterDemand and CompleteDemand. The frame picks the open step and works out
  the facts several steps read (`demandScene`, handed to each); it keeps the error line
  ResolvingCard draws.
-->
<script lang="ts">
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import './planPanel.css';
	import ResolvingCard from './ResolvingCard.svelte';
	import { PLAN_SHORT } from './shared';
	import type { PlanPanelProps } from './types';
	import PlanDifficulty from './shared/PlanDifficulty.svelte';
	import { diceNotYetLanded } from '#lib/plans/difficulty.js';
	import Buffet from './shared/Buffet.svelte';
	import { DEMANDER_SLOT, TARGET_SLOT, demandBuffet } from '#lib/plans/buffets.js';

	import PrepForm from './demand/PrepForm.svelte';
	import Narrate from './demand/Narrate.svelte';
	import DraftPicker from './demand/DraftPicker.svelte';
	import CounterDemand from './demand/CounterDemand.svelte';
	import CompleteDemand from './demand/CompleteDemand.svelte';
	import { demandBody, demandScene } from './demand/shared';
	import { demandNarrationOpen } from '#lib/plans/resolutionData/make_demands.js';
	import { ownRoll } from '#lib/plans/stepLabel.js';
	import { StepLine } from '#lib/plans/stepLine.svelte.js';

	let { ctx, plan = null, mode }: PlanPanelProps = $props();

	const players = $derived(ctx.players);
	const currentPlayerID = $derived(ctx.currentPlayerID);
	const rollOutcome = $derived(ctx.rollOutcome);

	const narrating = $derived(plan != null && demandNarrationOpen(plan, ownRoll(plan, ctx.activeRoll)));
	const scene = $derived(plan && mode !== 'prep' ? demandScene(ctx, plan) : null);

	// The error line ResolvingCard draws, filed under the step it was sent from, so it goes when the table
	// moves on, however late the answer or the news (#lib/plans/stepLine). Each pick of the draft is a step.
	const openStep = () => {
		if (narrating) return 'cast';
		if (rollOutcome === 'make') return `draft:${scene?.draftChoices.length}`;
		if (rollOutcome === 'mar') return scene?.counterPlaced ? 'complete' : 'counter';
		return 'roll';
	};
	const line = new StepLine(() => `${plan?.id}:${openStep()}`);
	const body = $derived(demandBody(narrating, rollOutcome));
</script>

{#if mode === 'prep'}
	<PrepForm {ctx} />
{:else if plan && scene}
	{@const targetPlan = scene.targetPlan}

	<ResolvingCard {plan} {players} error={line.text} step={body}>
		{#snippet against()}
			{#if targetPlan}
				against <PlayerName {players} id={targetPlan.preparer_id} />'s {PLAN_SHORT[targetPlan.plan_type] ??
					targetPlan.plan_type} (row {targetPlan.row_number})
			{:else}
				against an unknown plan
			{/if}
		{/snippet}

		<!-- Before the dice land: how hard the roll is (the target plan's difficulty plus the
		     power gap), and what each of the four options does against THIS target. After,
		     the draft's cards carry the same descriptions. -->
		{#if diceNotYetLanded(plan, ctx)}
			<PlanDifficulty {plan} {ctx} />
			{#if targetPlan}
				<Buffet
					tabs={demandBuffet(targetPlan.plan_type, { demander: DEMANDER_SLOT, target: TARGET_SLOT })}
					slots={{ players, ids: scene.slotIDs }}
				/>
			{/if}
		{/if}

		<!-- The demander's narration comes first, before any roll. Read from the stored state
		     (a demand parked on a roll before the step existed is never pulled back into it),
		     and from the plan's OWN roll: the table can hold another plan's. -->
		{#if body === 'cast'}
			<Narrate {ctx} {plan} bind:error={line.text} />

			<!-- While the dice are out the roll is the open step and carries its own heading,
		     so there is nothing to say until it lands. -->
		{:else if body === 'draft'}
			<DraftPicker {ctx} {plan} {scene} bind:error={line.text} />
		{:else if body === 'counter'}
			<CounterDemand {ctx} {plan} {scene} bind:error={line.text} />
		{/if}

		{#if scene.canComplete && currentPlayerID === plan.preparer_id}
			<CompleteDemand {ctx} {plan} bind:error={line.text} />
		{/if}
	</ResolvingCard>
{/if}
