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
	import { demandScene } from './demand/shared';
	import { demandNarrationOpen } from '#lib/plans/resolutionData/make_demands.js';
	import { ownRoll } from '#lib/plans/stepLabel.js';
	import { StepLine } from '#lib/plans/stepLine.svelte.js';

	let { ctx, plan = null, mode }: PlanPanelProps = $props();

	const players = $derived(ctx.players);
	const currentPlayerID = $derived(ctx.currentPlayerID);
	const rollOutcome = $derived(ctx.rollOutcome);

	const narrating = $derived(plan != null && demandNarrationOpen(plan, ownRoll(plan, ctx.activeRoll)));
	// The error line ResolvingCard draws. The cast form's is filed apart from the later steps', so it goes
	// with the form, however late the answer (#lib/plans/stepLine).
	const line = new StepLine(() => `${plan?.id}:${narrating ? 'cast' : 'later'}`);

	// A refused draft pick's reason stays through the load it starts, until the next tap or until the viewer's
	// own turn comes round again. The real viewer's turn, not the screen's: once the turn has passed, the
	// screen is drawn as a copy of the next picker's. Watched here, not in DraftPicker: the picker is built
	// afresh each time the screen turns into a copy or back (ResolvingCard's key), so it can't see the return.
	const myDraftTurn = $derived.by(() => {
		if (!plan) return false;
		const next = demandScene(ctx, plan).nextPickerID;
		return next != null && next === (ctx.viewerID ?? currentPlayerID);
	});
	let wasMyDraftTurn: boolean | null = null;
	$effect(() => {
		if (myDraftTurn && wasMyDraftTurn === false) line.text = '';
		wasMyDraftTurn = myDraftTurn;
	});
</script>

{#if mode === 'prep'}
	<PrepForm {ctx} />
{:else if plan}
	{@const scene = demandScene(ctx, plan)}
	{@const targetPlan = scene.targetPlan}

	<ResolvingCard {plan} {players} error={line.text}>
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
		{#if narrating}
			<Narrate {ctx} {plan} bind:error={line.text} />

			<!-- While the dice are out the roll is the open step and carries its own heading,
		     so there is nothing to say until it lands. -->
		{:else if rollOutcome === 'make'}
			<DraftPicker {ctx} {plan} {scene} bind:error={line.text} />
		{:else if rollOutcome === 'mar'}
			<CounterDemand {ctx} {plan} {scene} bind:error={line.text} />
		{/if}

		{#if scene.canComplete && currentPlayerID === plan.preparer_id}
			<CompleteDemand {ctx} {plan} bind:error={line.text} />
		{/if}
	</ResolvingCard>
{/if}
