<!-- ProposeDecreePanel.svelte
  Prep + resolve UI for Propose Decree (Tier 2, Power).

  Prep: notes (the decree text).

  Resolve has three phases:
    1. Council meeting — no dice roll yet. The preparer finalizes the decree's
       text and opens the debate (posting the proposed law to the chat).
       Once the debate is open, eligible players (ranked BELOW the preparer on power)
       leverage one asset to join, or decline: never before, since the game waits on one
       step at a time and a joiner decides on the final text. The
       signatory (highest-power council member; the preparer by default) can
       close the debate and call the roll only once it's open AND every eligible
       player has decided.
    2. Rolling — dice play out.
    3. Post-roll — passing the decree is automatic: the outcome carries no
       decision, so the server records it the instant the roll resolves
       (pdHandler.AutoApplyChoiceOnRoll) and the law-writing sub-flow opens with
       no "pass" click. On a mar the council then amends the body in turn (lowest
       power first). Finally the signatory places the addendum, and the preparer
       enacts the law (on a make, naming the resource it creates).

  The law goes into effect WITH its addendum, so the law row is created
  server-side only at enact-law, after it — not at make-choice. On a make the
  resource asset is created in that same step.

  This panel is the frame. Each step's UI lives in `decree/`: PrepForm, CouncilRoster,
  OpenDebate, JoinCouncil, CallRoll,
  Amend, Addendum and Enact. The frame picks the open step, works out the facts several steps
  read (`decreeScene`, handed to each), and keeps the error line ResolvingCard draws, which
  goes when the step it was said about does; each step owns the text or picks it types, which
  are on screen for the whole of the step's life.
-->
<script lang="ts">
	import './planPanel.css';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import ResolvingCard from './ResolvingCard.svelte';
	import TargetPlanDemandOverlay from './demand/TargetPlanDemandOverlay.svelte';
	import PlanDifficulty from './shared/PlanDifficulty.svelte';
	import { diceNotYetLanded } from '#lib/plans/difficulty.js';
	import Buffet from './shared/Buffet.svelte';
	import { DECREE_BUFFET } from '#lib/plans/buffets.js';
	import QuotedText from './shared/QuotedText.svelte';

	import { viewerOf, type PlanPanelProps } from './types';
	import OwnSettled from './shared/OwnSettled.svelte';
	import PrepForm from './decree/PrepForm.svelte';
	import CouncilRoster from './decree/CouncilRoster.svelte';
	import OpenDebate from './decree/OpenDebate.svelte';
	import JoinCouncil from './decree/JoinCouncil.svelte';
	import CallRoll from './decree/CallRoll.svelte';
	import Amend from './decree/Amend.svelte';
	import Addendum from './decree/Addendum.svelte';
	import Enact from './decree/Enact.svelte';
	import { decreeBody, decreeScene, decreeStep } from './decree/shared';
	import { noError, shownError, type StepError } from '#lib/plans/stepError.js';

	let { ctx, plan = null, mode }: PlanPanelProps = $props();

	const assets = $derived(ctx.assets);
	const players = $derived(ctx.players);
	const currentPlayerID = $derived(ctx.currentPlayerID);
	const plans = $derived(ctx.plans);
	const rollOutcome = $derived(ctx.rollOutcome);

	const scene = $derived(plan && mode !== 'prep' ? decreeScene(ctx, plan) : null);
	const step = $derived(plan && scene ? decreeStep(plan.id, scene, viewerOf(ctx)) : '');

	// The error line ResolvingCard draws, kept with the step its request was sent from, so it
	// goes when the table moves on from that step and stays while it hasn't.
	let failure = $state.raw<StepError>(noError);
	const resError = $derived(shownError(failure, step));
	// The step is fixed as the request is sent, so an answer is filed under the step that asked for it.
	function reportFor() {
		const from = step;
		return (text: string) => (failure = { step: from, text });
	}
</script>

{#if mode === 'prep'}
	<PrepForm {ctx} />
{:else if plan && scene}
	{@const body = decreeBody(scene, rollOutcome)}
	<ResolvingCard {plan} {players} error={resError} step={body}>
		<TargetPlanDemandOverlay {plan} {plans} {players} {assets} {currentPlayerID} onPlansChanged={ctx.onPlansChanged} />

		<!-- Before the dice land (the council meeting, and the roll itself): how hard the
		     roll is, and what a make or a mar of the law does. After, the law-writing
		     steps say what is happening. -->
		{#if diceNotYetLanded(plan, ctx) && !scene.outcomeApplied}
			<PlanDifficulty {plan} {ctx} />
			<Buffet tabs={DECREE_BUFFET} />
		{/if}

		<!-- Council roster (visible to all) ────────────────────────────── -->
		<CouncilRoster {ctx} {scene} />

		<!-- Council phase: finalize text → debate → join/decline → call-roll ── -->
		{#if body === 'open' || body === 'debate'}
			<!-- Step 1: the preparer finalizes the decree and opens the debate. -->
			{#if body === 'open'}
				<OpenDebate {ctx} {plan} {scene} {reportFor} />
			{:else}
				<!-- Debate open: the proposed law under discussion, centred: it is what the step is
				     about (Round 6). -->
				<QuotedText text={scene.lawText}>
					{#snippet label()}<PlayerName {players} id={plan.preparer_id} /> proposes{/snippet}
				</QuotedText>
			{/if}

			<!-- Join / decline — once the debate is open, never before: the game waits on one
			     step at a time, and a joiner leverages for or against the final text, so the
			     preparer states the decree first (RULINGS, Propose Decree; book p.47). The
			     server refuses an earlier join (pdDebateNotOpenMsg). One screen for whoever the
			     game waits on: a deciding player's own, and a watcher's copy of the FIRST one
			     owed (the panel is drawn as them, ctx.currentPlayerID), never one per decider
			     (round 16). -->
			{#if scene.debateStarted && scene.canDecide}
				<JoinCouncil {ctx} {plan} {scene} {reportFor} />
			{/if}
			<!-- A joiner who has declined: their own part, settled, beside the copy of the next one (the
			     roster says it publicly; this is the viewer's own line, as main had it). -->
			{#if ctx.copy && scene.debateStarted && scene.declined.includes(viewerOf(ctx) ?? -1)}
				<OwnSettled>You declined to join the council.</OwnSettled>
			{/if}

			<!-- Step 4: the signatory closes the debate (only once it's open and
			     every eligible player has decided). -->
			{#if scene.amSignatory && scene.debateStarted}
				<CallRoll {ctx} {plan} {scene} {reportFor} />
			{/if}

			<!-- Passing the decree is automatic (the outcome is whatever the dice say), so
		     there's no gate between the roll and the law-writing sub-flow below: the
		     server records it as the dice land (pdHandler.AutoApplyChoiceOnRoll). While
		     they are out the roll is the open step and carries its own heading; the
		     moment after is too short to say anything about. -->

			<!-- Decree passed: (mar) amendments → addendum (enacts) → complete ──── -->
		{:else if body !== ''}
			<div class="complete-section">
				<!-- The roll's result is a finished line above ("Rolled MAKE"), and the heading
				     names the step, so neither is said again here. The law is the text the step
				     is about: centred, live (it reflects each amendment so far). -->
				<QuotedText
					text={scene.lawText}
					then={scene.addendumPlaced && scene.addendum
						? { connector: scene.addendumConnector, text: scene.addendum }
						: null}
				>
					{#snippet label()}{scene.lawEnacted ? 'The law, enacted' : 'The law'}{/snippet}
				</QuotedText>

				<!-- Mar amendment chain (sequential, lowest power first). -->
				{#if body === 'amend'}
					<Amend {ctx} {plan} {scene} {reportFor} />
				{/if}

				<!-- Signatory's addendum (after amendments; required step, comes
				     immediately before the preparer enacts). -->
				{#if body === 'addendum' && scene.amAddendumActor}
					<Addendum {ctx} {plan} {scene} {reportFor} />
				{/if}

				<!-- Enactment (preparer; terminal). -->
				{#if body === 'enact' && scene.amChoiceActor}
					<Enact {ctx} {plan} {scene} {reportFor} />
				{/if}
			</div>
		{/if}
	</ResolvingCard>
{/if}
