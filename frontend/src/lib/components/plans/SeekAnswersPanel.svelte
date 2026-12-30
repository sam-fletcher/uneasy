<!-- SeekAnswersPanel.svelte
  Prep + resolve UI for Seek Answers (Tier 1, Knowledge).

  Flow:
  - Prep: notes textarea (required).
  - Resolve: dice roll → pick option counts (repeatable, total = dice result)
    → submit via makeChoice → fill a sub-form per pick (break_resource,
    reveal_secret, declare_truth, ask_question) → complete. ask_question is a
    two-sided flow: the target answers (or, if they outrank the preparer on
    knowledge, vetoes the first question once).

  The option list is the same for make and mar (per spec). Each resource may
  be flawed at most once ("overlooked until now"), so flawed resources drop
  out of the pickers. On a mar the preparer must additionally describe a flaw
  in (difficulty − result) of their OWN resources; that penalty sub-flow blocks
  completion until satisfied.

  This panel is the frame. Each step's UI lives in `seek/`: PrepForm, PreRoll,
  PickOptions, AnswerQuestion and AfterChoices (which holds the sub-steps: BreakResource,
  RevealSecret, DeclareTruth, AskQuestion, MarPenalty). The frame picks the open step,
  works out the facts several steps read (`seekScene`, handed to each), and keeps what
  has to outlive a step: the picks and typed text (`SeekDrafts`) and the error line.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import './planPanel.css';
	import ResolvingCard from './ResolvingCard.svelte';
	import TargetPlanDemandOverlay from './demand/TargetPlanDemandOverlay.svelte';
	import { useSecretCounts } from '#lib/assets/secretCountsContext.js';

	import type { PlanPanelProps } from './types';
	import Buffet from './shared/Buffet.svelte';
	import PlanDifficulty from './shared/PlanDifficulty.svelte';
	import { diceNotYetLanded } from '#lib/plans/difficulty.js';

	import PrepForm from './seek/PrepForm.svelte';
	import PreRoll from './seek/PreRoll.svelte';
	import PickOptions from './seek/PickOptions.svelte';
	import AnswerQuestion from './seek/AnswerQuestion.svelte';
	import AfterChoices from './seek/AfterChoices.svelte';
	import { SeekDrafts } from './seek/drafts.svelte';
	import { BUFFET_TABS, seekBody, seekScene, seekStep } from './seek/shared';
	import { scopeHash, useSavedPlanText } from '#lib/savedText.svelte.js';
	import { parseResolutionData } from './shared';
	import { StepLine } from '#lib/plans/stepLine.svelte.js';

	let { ctx, plan = null, mode }: PlanPanelProps = $props();

	const assets = $derived(ctx.assets);
	const players = $derived(ctx.players);
	const currentPlayerID = $derived(ctx.currentPlayerID);
	const plans = $derived(ctx.plans);
	const rollOutcome = $derived(ctx.rollOutcome);

	const scene = $derived(plan && mode !== 'prep' ? seekScene(ctx, plan, (id) => secretCounts?.known(id) ?? 0) : null);
	// The error line ResolvingCard draws, filed under the step that sent it, so it is not drawn over the
	// next, however late the answer (#lib/plans/stepLine).
	const line = new StepLine(() => `${plan?.id}:${scene ? seekStep(scene) : ''}`);

	// What the viewer has picked or typed and not yet sent, held here (see drafts.svelte.ts).
	const drafts = new SeekDrafts((field) =>
		useSavedPlanText(
			() => ctx,
			() => {
				if (!plan) return null;
				// An answer belongs to its question: a vetoed one's replacement starts blank.
				const question =
					field === 'answer' ? (parseResolutionData(plan).seek_answers?.pending_question?.question ?? '') : '';
				return `${plan.id}:seek:${field}:${question && scopeHash(question)}`;
			},
		),
	);

	$effect(() => {
		const done = scene?.done;
		if (done) untrack(() => drafts.seen(done));
	});

	const body = $derived(scene ? seekBody(scene, rollOutcome, currentPlayerID) : '');

	// The viewer's own lookup of how many of an asset's secrets they can already read,
	// which "learn an asset's secrets" needs; it comes from context, so it is fetched here.
	const secretCounts = useSecretCounts();
</script>

{#if mode === 'prep'}
	<PrepForm {ctx} />
{:else if plan && scene}
	<ResolvingCard {plan} {players} error={line.text} step={body}>
		<TargetPlanDemandOverlay {plan} {plans} {players} {assets} {currentPlayerID} onPlansChanged={ctx.onPlansChanged} />
		<!-- How hard the roll is, for everyone, until the dice land. -->
		{#if diceNotYetLanded(plan, ctx)}
			<PlanDifficulty {plan} {ctx} />
		{/if}
		{#if !scene.choicesDone}
			<Buffet tabs={BUFFET_TABS} />
		{/if}
		{#if body === 'cast'}
			<PreRoll {ctx} {plan} {scene} bind:error={line.text} />

			<!-- While the dice are out the roll is the open step and carries its own
		     heading, so there is nothing to say until it lands. -->
		{:else if body === 'pick'}
			<PickOptions {ctx} {plan} {scene} {drafts} bind:error={line.text} />
		{:else if body === 'answer' && scene.pendingQuestion != null}
			<AnswerQuestion {ctx} {plan} {scene} pendingQuestion={scene.pendingQuestion} {drafts} bind:error={line.text} />
		{:else if body === 'after'}
			<AfterChoices {ctx} {plan} {scene} {drafts} bind:error={line.text} />
		{/if}
	</ResolvingCard>
{/if}
