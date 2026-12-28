<!-- SpreadPropagandaPanel.svelte
  Prep + resolve UI for the Spread Propaganda plan.
  Resolve flow: pre-roll narration → dice roll → make/mar choices → complete.
  The make's artifact step also carries a short narration of the changes society
  undergoes (book p.58) — one step, no extra gate.

  This panel is the frame. Each step's UI lives in `propaganda/`: PrepForm, PreRoll,
  PickOptions and AfterChoices (CreateArtifact, GivePeer, BreakSelf). The frame picks the
  open step and works out the facts several steps read (`propagandaScene`, handed to each);
  it keeps the error line ResolvingCard draws, and each step its own picks and typed text.
-->
<script lang="ts">
	import './planPanel.css';
	import ResolvingCard from './ResolvingCard.svelte';
	import TargetPlanDemandOverlay from './demand/TargetPlanDemandOverlay.svelte';
	import QuotedText from './shared/QuotedText.svelte';
	import Buffet from './shared/Buffet.svelte';
	import PlanDifficulty from './shared/PlanDifficulty.svelte';
	import { diceNotYetLanded } from '#lib/plans/difficulty.js';
	import type { PlanPanelProps } from './types';

	import PrepForm from './propaganda/PrepForm.svelte';
	import PreRoll from './propaganda/PreRoll.svelte';
	import PickOptions from './propaganda/PickOptions.svelte';
	import AfterChoices from './propaganda/AfterChoices.svelte';
	import { BUFFET_TABS, propagandaBody, propagandaScene, propagandaStep } from './propaganda/shared';
	import { StepLine } from '#lib/plans/stepLine.svelte.js';

	let { ctx, plan = null, mode }: PlanPanelProps = $props();

	const assets = $derived(ctx.assets);
	const players = $derived(ctx.players);
	const currentPlayerID = $derived(ctx.currentPlayerID);
	const plans = $derived(ctx.plans);
	const rollOutcome = $derived(ctx.rollOutcome);

	const scene = $derived(plan && mode !== 'prep' ? propagandaScene(ctx, plan) : null);
	// The error line ResolvingCard draws, filed under the step that sent it, so it is not drawn over the
	// next, however late the answer (#lib/plans/stepLine).
	const line = new StepLine(() => `${plan?.id}:${scene ? propagandaStep(scene) : ''}`);
</script>

{#if mode === 'prep'}
	<PrepForm {ctx} />
{:else if plan && scene}
	{@const body = propagandaBody(scene, rollOutcome)}
	<ResolvingCard {plan} {players} error={line.text} showNotes={false} step={body}>
		<TargetPlanDemandOverlay {plan} {plans} {players} {assets} {currentPlayerID} onPlansChanged={ctx.onPlansChanged} />
		<!-- How hard the roll is, for everyone, until the dice land. -->
		{#if diceNotYetLanded(plan, ctx)}
			<PlanDifficulty {plan} {ctx} />
		{/if}
		{#if !scene.choicesDone}
			<Buffet tabs={BUFFET_TABS} />
		{/if}
		<!-- The message. Before the pre-roll the prep note is only a draft (principle
		     2) and is labelled so; after it, the stated version replaces it. -->
		{#if scene.preRollDone && scene.spData.pre_roll_text}
			<QuotedText text={scene.spData.pre_roll_text}>
				{#snippet label()}The message{/snippet}
			</QuotedText>
		{:else if plan.preparation_notes && (scene.preRollDone || !scene.isPreparer)}
			<QuotedText text={plan.preparation_notes}>
				{#snippet label()}{scene.preRollDone ? 'The message, as prepared' : 'A draft of the message'}{/snippet}
			</QuotedText>
		{/if}

		{#if body === 'cast'}
			<PreRoll {ctx} {plan} {scene} bind:error={line.text} />

			<!-- While the dice are out the roll is the open step and carries its own
		     heading, so there is nothing to say until it lands. -->
		{:else if body === 'pick'}
			<PickOptions {ctx} {plan} {scene} bind:error={line.text} />
		{:else if body === 'after'}
			<AfterChoices {ctx} {plan} {scene} bind:error={line.text} />
		{/if}
	</ResolvingCard>
{/if}
