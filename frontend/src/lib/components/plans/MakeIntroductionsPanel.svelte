<!-- MakeIntroductionsPanel.svelte
  Prep + resolve UI for the Make Introductions plan.
  Resolve flow: name the peers → dice roll → make/mar → arrivals → complete.

  The peers named pre-roll are DRAFTS, not assets: nobody joins a retinue until
  they arrive, and arriving is what creates them (adr/DRAFT_PEERS_AND_BLANK_ASSETS_PLAN.md
  D4). So this panel addresses peers by draft id throughout, reads their names
  out of resolution_data rather than the asset list. Two arrival forms are drawn:

    - the preparer's (`introductions/Arrival`), for the make step's "add marginalia to each"
      and for a delayed peer finally turning up on their rescheduled row;
    - another player's (`introductions/AuthorMarginalia`), for the two mar outcomes whose
      marginalia isn't the preparer's to write.

  This panel is the frame. Each step's UI lives in `introductions/`: PrepForm, NamePeers,
  Arrival, MarFates (AuthorMarginalia, ResolvePeer and FatesMirror). The frame picks the open
  step and works out the facts several steps read (`introductionsScene`, handed to each); it
  keeps the error line ResolvingCard draws, and each step its own typed text and picks.
-->
<script lang="ts">
	import './planPanel.css';
	import ResolvingCard from './ResolvingCard.svelte';
	import Buffet from './shared/Buffet.svelte';
	import PlanDifficulty from './shared/PlanDifficulty.svelte';
	import { diceNotYetLanded } from '#lib/plans/difficulty.js';
	import TargetPlanDemandOverlay from './demand/TargetPlanDemandOverlay.svelte';
	import type { PlanPanelProps } from './types';

	import PrepForm from './introductions/PrepForm.svelte';
	import NamePeers from './introductions/NamePeers.svelte';
	import Arrival from './introductions/Arrival.svelte';
	import MarFates from './introductions/MarFates.svelte';
	import { MI_BUFFET_TABS, introductionsScene } from './introductions/shared';
	import { noError, shownError, writeError } from '#lib/plans/stepError.js';

	let { ctx, plan = null, mode }: PlanPanelProps = $props();

	const assets = $derived(ctx.assets);
	const players = $derived(ctx.players);
	const currentPlayerID = $derived(ctx.currentPlayerID);
	const plans = $derived(ctx.plans);
	const rollOutcome = $derived(ctx.rollOutcome);

	// The error line ResolvingCard draws; every resolve step writes it, and it is drawn only
	// while the step that was refused is still the open one.
	let errorLine = $state.raw(noError);
	const write = (step: string, text: string) => (errorLine = writeError(errorLine, text, step));
</script>

{#if mode === 'prep'}
	<PrepForm {ctx} />
{:else if plan}
	{@const scene = introductionsScene(ctx, plan)}

	<ResolvingCard {plan} {players} error={shownError(errorLine, scene.openStep)}>
		<TargetPlanDemandOverlay {plan} {plans} {players} {assets} {currentPlayerID} onPlansChanged={ctx.onPlansChanged} />
		{#if !scene.isDelayedArrival && diceNotYetLanded(plan, ctx) && !scene.choicesDone}
			<!-- Before the dice land: how hard the roll is, and what it can bring. -->
			{#if scene.miPeerCountTarget > 0}
				<PlanDifficulty {plan} {ctx} />
			{/if}
			<Buffet tabs={MI_BUFFET_TABS} />
		{/if}
		{#if scene.isDelayedArrival}
			{#if scene.arrivingDraft && scene.isActor}
				<Arrival
					{ctx}
					{plan}
					{scene}
					delayed
					bind:error={() => shownError(errorLine, scene.openStep), (text) => write(scene.openStep, text)}
				/>
			{/if}
		{:else if scene.needsPeerNaming && scene.isPreparer}
			<NamePeers {ctx} {plan} {scene} />

			<!-- While the dice are out the roll is the open step and carries its own
		     heading, so there is nothing to say until it lands. -->
		{:else if rollOutcome === 'make'}
			<!-- The make has one option, so the server applies it when the dice land and
			     the arrival forms start immediately; the last arrival ends the plan. -->
			{#if scene.choicesDone && scene.arrivingDraft && scene.isActor}
				<Arrival
					{ctx}
					{plan}
					{scene}
					bind:error={() => shownError(errorLine, scene.openStep), (text) => write(scene.openStep, text)}
				/>
			{/if}
		{:else if rollOutcome === 'mar'}
			{#if scene.marPending}
				<MarFates
					{ctx}
					{plan}
					{scene}
					bind:error={() => shownError(errorLine, scene.openStep), (text) => write(scene.openStep, text)}
				/>
			{/if}
		{/if}
	</ResolvingCard>
{/if}
