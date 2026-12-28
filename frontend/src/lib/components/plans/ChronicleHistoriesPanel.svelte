<!-- ChronicleHistoriesPanel.svelte
  Prep + resolve UI for Chronicle Histories (Tier 1, Knowledge).

  Prep: notes only (the historical problem).

  Resolve:
    - Pre-roll: every player sees a live difficulty meter
      (max(knowledge rank, #invoked)), which stays through the cast and the roll
      and goes when the dice land, and the shared Buffet reference. The
      preparer checkboxes the artifacts to invoke (the meter updates live from
      the selection), writes the scene, and submits once: castChronicleRoll
      records the invocations, posts the scene as the preparer's narration, and
      casts the dice.
    - Make (preparer): options are submitted ONE AT A TIME via makeStep
      (result-many total), each with optional narration folded into its log
      entry, leaving breathing room for chat narration between picks. An
      in-panel counter shows how many remain; completion is gated server-side
      (make_budget / make_choices_done). break_artifact / invoke_another carry
      their target in the same submit (no separate sub-flow).
    - Mar (all players): every non-preparer gets a single-choice picker and
      submits via marChoice. The preparer sees the received choices.

  Pre-roll artifact-invocation is gated by resolution_data.invoke_phase_closed,
  which the server flips true inside the cast-roll route.

  This panel is the frame. Each step's UI lives in `histories/`: PrepForm, PreRoll,
  MakeStep (PickMake, ResolvedSoFar) and MarStep (PickMar), with InvokedArtifacts between.
  The frame picks the open step and works out the facts several steps read
  (`chronicleScene`, handed to each); it keeps the error line ResolvingCard draws, and the
  artifacts ticked to invoke (`InvokePicks`), which the difficulty meter above the steps
  reads as they are ticked.
-->
<script lang="ts">
	import './planPanel.css';
	import ResolvingCard from './ResolvingCard.svelte';
	import TargetPlanDemandOverlay from './demand/TargetPlanDemandOverlay.svelte';
	import PlanDifficulty from './shared/PlanDifficulty.svelte';
	import { diceNotYetLanded } from '#lib/plans/difficulty.js';
	import Buffet from './shared/Buffet.svelte';
	import type { PlanPanelProps } from './types';

	import PrepForm from './histories/PrepForm.svelte';
	import InvokedArtifacts from './histories/InvokedArtifacts.svelte';
	import PreRoll from './histories/PreRoll.svelte';
	import MakeStep from './histories/MakeStep.svelte';
	import MarStep from './histories/MarStep.svelte';
	import { InvokePicks } from './histories/picks.svelte';
	import { BUFFET_TABS, chronicleBody, chronicleScene } from './histories/shared';
	import { StepLine } from '#lib/plans/stepLine.svelte.js';

	let { ctx, plan = null, mode }: PlanPanelProps = $props();

	const assets = $derived(ctx.assets);
	const players = $derived(ctx.players);
	const currentPlayerID = $derived(ctx.currentPlayerID);
	const plans = $derived(ctx.plans);
	const rollOutcome = $derived(ctx.rollOutcome);

	const scene = $derived(plan && mode !== 'prep' ? chronicleScene(ctx, plan) : null);
	// The error line ResolvingCard draws, filed under the step it was sent from, so it goes when the table
	// moves on, however late the answer or the news (#lib/plans/stepLine). Each pick of a make is a step.
	// A mar's picks go in any order, so there the step is the screen's own: whose it is, and whether they
	// have chosen. Another player's pick leaves it in front.
	const openStep = () => {
		if (!scene) return '';
		if (!scene.invokePhaseClosed) return 'cast';
		if (rollOutcome === 'mar') return `mar:${currentPlayerID}:${scene.myMarSubmitted}:${scene.allMarSubmitted}`;
		return `make:${scene.makeRemaining}`;
	};
	const line = new StepLine(() => `${plan?.id}:${openStep()}`);
	const body = $derived(scene ? chronicleBody(scene, rollOutcome) : '');

	// The artifacts ticked to invoke, held here because the difficulty piece reads them.
	const picks = new InvokePicks();
</script>

{#if mode === 'prep'}
	<PrepForm {ctx} />
{:else if plan && scene}
	<!-- The piece (shared/PlanDifficulty) works out max(knowledge rank, #invoked), clamped
	     to the book's 1–6 band, from the table's rankings: the rank is the ringed stop and the
	     artifacts past it are the bracket. Before the cast the preparer's count is their live,
	     uncommitted tick count; for everyone else, and for the preparer once the artifacts are
	     cast, it is what the plan has recorded. -->
	{@const liveInvokedCount = !scene.invokePhaseClosed && scene.isPreparer ? picks.selected.length : undefined}

	<ResolvingCard {plan} {players} error={line.text} step={body}>
		<TargetPlanDemandOverlay {plan} {plans} {players} {assets} {currentPlayerID} onPlansChanged={ctx.onPlansChanged} />

		<!-- The difficulty piece, read-only to all. It is the table's cue to help or
		     interfere, so it stays through the cast and the roll, and goes when the dice
		     land. Before the cast the preparer can still raise it (the bracket grows as they
		     tick); after, the artifacts are final. -->
		{#if diceNotYetLanded(plan, ctx)}
			<PlanDifficulty {plan} {ctx} invokedCount={liveInvokedCount} />
		{/if}

		<!-- "What can happen" reference (shared) ──────────────────────────── -->
		<Buffet tabs={BUFFET_TABS} />

		<!-- Invoked artifacts — context once the dice are cast ──────────────── -->
		{#if scene.invokePhaseClosed && scene.invokedArtifacts.length > 0}
			<InvokedArtifacts {ctx} {scene} />
		{/if}

		<!-- Pre-roll: choose artifacts + set the scene, one submit. Everyone sees
		     the same UI; non-preparers see it read-only (no live selection). ── -->
		{#if body === 'cast'}
			<PreRoll {ctx} {plan} {scene} {picks} bind:error={line.text} />
		{/if}

		<!-- While the dice are out the roll is the open step and carries its own
		     heading, so there is nothing to say here until it lands. -->
		{#if body === 'make'}
			<MakeStep {ctx} {plan} {scene} bind:error={line.text} />
		{:else if body === 'mar'}
			<MarStep {ctx} {plan} {scene} bind:error={line.text} />
		{/if}
	</ResolvingCard>
{/if}
