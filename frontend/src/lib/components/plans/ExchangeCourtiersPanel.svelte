<!-- ExchangeCourtiersPanel.svelte
  Prep + resolve UI for the Exchange Courtiers plan.
  Resolve flow: fair trade → dice roll → make/mar choices → messy break
  (when required) → complete.

  This panel is the frame. Each step's UI lives in `courtiers/`: PrepForm, FairTrade,
  RollStakes, PickChoice and AfterChoices (MessyBreak, Riposte). The frame picks the open
  step and works out the facts several steps read (`courtiersScene`, handed to each); it
  keeps the error line ResolvingCard draws, and each step its own picks.
-->
<script lang="ts">
	import AssetName from '#lib/components/shared/AssetName.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import './planPanel.css';
	import ResolvingCard from './ResolvingCard.svelte';
	import Buffet from './shared/Buffet.svelte';
	import PlanDifficulty from './shared/PlanDifficulty.svelte';
	import { diceNotYetLanded } from '#lib/plans/difficulty.js';
	import TargetPlanDemandOverlay from './demand/TargetPlanDemandOverlay.svelte';
	import type { PlanPanelProps } from './types';

	import PrepForm from './courtiers/PrepForm.svelte';
	import FairTrade from './courtiers/FairTrade.svelte';
	import RollStakes from './courtiers/RollStakes.svelte';
	import PickChoice from './courtiers/PickChoice.svelte';
	import AfterChoices from './courtiers/AfterChoices.svelte';
	import { EC_BUFFET_TABS, courtiersScene } from './courtiers/shared';
	import { StepLine } from '#lib/plans/stepLine.svelte.js';

	let { ctx, plan = null, mode }: PlanPanelProps = $props();

	const assets = $derived(ctx.assets);
	const players = $derived(ctx.players);
	const currentPlayerID = $derived(ctx.currentPlayerID);
	const plans = $derived(ctx.plans);
	const rollActive = $derived(ctx.rollActive);
	const rollOutcome = $derived(ctx.rollOutcome);

	const scene = $derived(plan && mode !== 'prep' ? courtiersScene(ctx, plan) : null);
	// The fair trade is two moves by two players: the target's offer, then the preparer's answer to it.
	// Whether an offer stands, not which one: "the offer has changed" speaks to the answer still owed.
	const step = $derived.by(() => {
		if (scene == null || scene.ftAccepted != null || rollActive) return 'later';
		return scene.ftAssetID == null ? 'offer' : 'answer';
	});
	// The error line ResolvingCard draws, filed under the step that sent it, so it is not drawn over the
	// next, however late the answer (#lib/plans/stepLine).
	const line = new StepLine(() => `${plan?.id}:${step}`);
</script>

{#if mode === 'prep'}
	<PrepForm {ctx} />
{:else if plan && scene}
	<!-- The trade's subject is fixed at preparation, so the preparation line says it. -->
	<ResolvingCard {plan} {players} error={line.text}>
		{#snippet against()}for <PlayerName {players} id={plan.target_player_id} />'s <AssetName
				{assets}
				id={plan.target_asset_id}
			/>{/snippet}
		<TargetPlanDemandOverlay {plan} {plans} {players} {assets} {currentPlayerID} onPlansChanged={ctx.onPlansChanged} />
		<!-- Reference the full make/mar options only up to the roll. Once an
		     outcome is in, the picker carries those descriptions, so showing the
		     Buffet too would state them twice. -->
		{#if diceNotYetLanded(plan, ctx)}
			<!-- How hard the roll is, for everyone, until this plan's dice land. -->
			<PlanDifficulty {plan} {ctx} />
			<Buffet tabs={EC_BUFFET_TABS} />
		{/if}
		{#if scene.ftAccepted == null && !rollActive}
			<FairTrade {ctx} {plan} {scene} bind:error={line.text} />
		{:else if rollActive && !scene.choicesDone}
			<RollStakes {ctx} {plan} {scene} />
		{:else if rollOutcome != null && !scene.choicesDone}
			<PickChoice {ctx} {plan} {scene} outcome={rollOutcome} bind:error={line.text} />
		{:else if scene.choicesDone || (rollOutcome == null && scene.ftAccepted === true)}
			<AfterChoices {ctx} {plan} {scene} bind:error={line.text} />
		{/if}
	</ResolvingCard>
{/if}
