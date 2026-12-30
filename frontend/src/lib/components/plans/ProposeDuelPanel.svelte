<!-- ProposeDuelPanel.svelte
  Prep + resolve UI for Propose Duel (Tier 3, Esteem, delay 5).

  Resolution is driven by resolution_data.duel_phase:
    setup    — who duels (a peer; main character by default) + a single
               combined stake commit (which assets, count derived). Both stay
               hidden from the opponent until both commit, then → bouts.
    bouts    — declarer/responder bout loop with hidden dice.
    roll     — standard dice roll with accumulated bout dice pre-loaded.
    done     — stakes claimed; the plan resolves itself (no Complete step).

  This panel is a dispatcher. The per-phase UI lives in `duel/`: PrepForm,
  SetupPhase, BoutsPhase, RollPhase. The parent owns the duel-state fetch, WS
  subscription, and shared identity/derivation work; children get slices +
  onPlansChanged + (where needed) an onRefresh callback that re-runs
  `getDuelState`.
-->
<script lang="ts">
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import './planPanel.css';
	import { onDestroy, onMount } from 'svelte';
	import { useWindowEvents } from '#lib/useWindowEvents.js';
	import { newestRead } from '#lib/sync/newestRead.js';
	import { getDuelState, type DuelStake, type DuelBout, type DuelStateResponse, type Asset } from '#lib/api/index.js';
	import ResolvingCard from './ResolvingCard.svelte';
	import TargetPlanDemandOverlay from './demand/TargetPlanDemandOverlay.svelte';
	import PlanDifficulty from './shared/PlanDifficulty.svelte';
	import { diceNotYetLanded } from '#lib/plans/difficulty.js';
	import Buffet from './shared/Buffet.svelte';
	import { DUEL_BUFFET } from '#lib/plans/buffets.js';
	import { parseResolutionData, pendingAimSettler } from './shared';

	import PrepForm from './duel/PrepForm.svelte';
	import SetupPhase from './duel/SetupPhase.svelte';
	import OwnSettled from './shared/OwnSettled.svelte';
	import BoutsPhase from './duel/BoutsPhase.svelte';
	import BoutExplainer from './duel/BoutExplainer.svelte';
	import BoutsLine from './duel/BoutsLine.svelte';
	import RollPhase from './duel/RollPhase.svelte';
	import { duelBody, duelerOf, type DuelRes, withHeldDice } from './duel/shared';
	import SetPiece from './shared/SetPiece.svelte';
	import FinishedStep from './shared/FinishedStep.svelte';
	import AssetTypeIcon from '#lib/components/AssetTypeIcon.svelte';
	import AssetName from '#lib/components/shared/AssetName.svelte';

	import { viewerOf, type PlanPanelProps } from './types';

	let { ctx, plan = null, mode }: PlanPanelProps = $props();

	const assets = $derived(ctx.assets);
	const players = $derived(ctx.players);
	const rankings = $derived(ctx.rankings);
	const currentPlayerID = $derived(ctx.currentPlayerID);
	const plans = $derived(ctx.plans);
	const rollOutcome = $derived(ctx.rollOutcome);
	const activeRoll = $derived(ctx.activeRoll);
	const onPlansChanged = $derived(ctx.onPlansChanged);

	// ── Resolve: parse resolution_data ───────────────────────────────────────
	const duelRes = $derived.by<DuelRes>(() => {
		const d = parseResolutionData(plan).duel ?? {};
		return {
			duelType: d.duel_type ?? '',
			phase: d.phase ?? '',
			initiativeID: d.initiative_player_id ?? null,
			prepChampID: d.preparer_champion_id ?? null,
			targChampID: d.target_champion_id ?? null,
			prepChampDeclared: d.preparer_champion_declared ?? false,
			targChampDeclared: d.target_champion_declared ?? false,
			currentBout: d.current_bout ?? 0,
		};
	});

	// ── Participant identity helpers ─────────────────────────────────────────
	const amPreparer = $derived(plan != null && currentPlayerID === plan.preparer_id);
	const amTarget = $derived(plan != null && plan.target_player_id != null && currentPlayerID === plan.target_player_id);
	const amParticipant = $derived(amPreparer || amTarget);

	function esteemRank(playerID: number | null): number | null {
		if (playerID == null) return null;
		const r = rankings.find((x) => x.category === 'esteem' && x.player_id === playerID);
		return r?.rank ?? null;
	}
	// The stake cap is worked out in SetupPhase from this rank. It is null until the rank
	// has loaded, and the cap is then not drawn at all: never a guessed one.
	const myEsteemRank = $derived(esteemRank(currentPlayerID));

	// ── Duel-state fetch + live refresh ──────────────────────────────────────
	let duelState = $state<DuelStateResponse | null>(null);
	let duelStateError = $state('');
	let lastFetchedPlanID = $state<number | null>(null);

	// A move asks for this read from its event, and again from the plan row when it changed one. With two
	// duellists staking moments apart, an older answer can land last: only the newest-sent one is drawn, and a
	// failed read is asked once more, keeping what is drawn (lib/sync/newestRead). A bout's move brings what everyone
	// may see in its own message (onDuelEvent), so the hand-off has nothing to hold for this read.
	const duelRead = newestRead({
		ask: () => getDuelState(plan!.id),
		land: (next) => {
			duelState = next;
			duelStateError = '';
		},
		fail: (e) => (duelStateError = e instanceof Error ? e.message : 'Could not load duel state.'),
		retryMs: 3000,
	});
	onDestroy(() => duelRead.destroy());
	async function refreshDuelState() {
		if (plan) await duelRead.refresh();
	}

	function onDuelEvent(e: Event) {
		const detail = (e as CustomEvent<{ plan_id: number; view?: DuelStateResponse }>).detail;
		if (!plan || detail?.plan_id !== plan.id) return;
		// The message carries what everyone may see of the duel, so the move is drawn in its own frame, and
		// reads already out are dropped. The read still follows, for the dice only this viewer sees.
		if (detail.view) duelRead.carried(withHeldDice(detail.view, duelState));
		void refreshDuelState(); // catches its own errors
	}

	onMount(() => {
		if (mode === 'resolve' && plan) {
			lastFetchedPlanID = plan.id;
			void refreshDuelState(); // catches its own errors
		}
	});
	useWindowEvents(
		[
			'duel.champion_elected',
			'duel.stakes_selected',
			'duel.bout_declared',
			'duel.bout_resolved',
			'duel.bouts_complete',
		],
		onDuelEvent,
	);

	$effect(() => {
		if (mode === 'resolve' && plan && plan.id !== lastFetchedPlanID) {
			lastFetchedPlanID = plan.id;
			void refreshDuelState(); // catches its own errors
		}
	});
	// Runs for each new `duelRes`, not only a new phase: a resync hands the page a new plan, which is how a
	// bout declared while the phone was away is read. Keyed on the phase's value it would be missed.
	$effect(() => {
		void duelRes.phase;
		if (mode === 'resolve' && plan) void refreshDuelState(); // catches its own errors
	});

	// ResolvingCard's line is the read's. When a move's line would say the same, as with no connection, only the
	// move's is drawn: it is beside the button the player is looking at (docs/style/errors.md, rule 2). Each
	// step's `speaksFor` says when.
	let setupPhase = $state<ReturnType<typeof SetupPhase> | null>(null);
	let boutsPhase = $state<ReturnType<typeof BoutsPhase> | null>(null);
	let rollPhase = $state<ReturnType<typeof RollPhase> | null>(null);
	const stepError = $derived(
		setupPhase?.speaksFor(duelStateError) ||
			boutsPhase?.speaksFor(duelStateError) ||
			rollPhase?.speaksFor(duelStateError)
			? ''
			: duelStateError,
	);

	const stakes = $derived<DuelStake[]>(duelState?.stakes ?? []);
	const bouts = $derived<DuelBout[]>(duelState?.bouts ?? []);

	const preparerStakes = $derived(plan == null ? [] : stakes.filter((s) => s.player_id === plan.preparer_id));
	const targetStakes = $derived(plan == null ? [] : stakes.filter((s) => s.player_id === plan.target_player_id));
	const myStakes = $derived(stakes.filter((s) => s.player_id === currentPlayerID));
	const myUnresolvedStakes = $derived(myStakes.filter((s) => !s.is_resolved));

	// The Make Demands winner still to settle the opponent: the duel's first step waits.
	const aimSettler = $derived(plan ? pendingAimSettler(plan, plans) : null);
	const body = $derived(duelBody(aimSettler == null, duelRes.phase));

	// Setup is over once the duel is in its bouts, its roll or done.
	const setupOver = $derived(['bouts', 'roll', 'done'].includes(duelRes.phase));
	const preparerDueler = $derived(plan ? duelerOf(assets, plan.preparer_id, duelRes.prepChampID) : null);
	const targetDueler = $derived(plan ? duelerOf(assets, plan.target_player_id, duelRes.targChampID) : null);
</script>

{#snippet duelSide(playerID: number | null, peer: Asset | null)}
	<PlayerName {players} id={playerID} />{#if peer != null}'s <AssetName name={peer.name} id={peer.id} />{/if}
{/snippet}

{#if mode === 'prep'}
	<PrepForm {ctx} />
{:else if plan}
	<ResolvingCard {plan} {players} error={stepError} step={body}>
		<!-- Setup is a finished step once the bouts begin, and carries what it settled: the
		     pairing, as plain text (the set piece is for the setup step itself). Owner
		     ruling 2026-11-25. -->
		{#snippet finished()}
			{#if setupOver}
				<FinishedStep>
					{#snippet mark()}<span class="stakes-mark"><AssetTypeIcon type="peer" size={16} /></span>{/snippet}
					Stakes set: {@render duelSide(plan.preparer_id, preparerDueler)} faces {@render duelSide(
						plan.target_player_id,
						targetDueler,
					)}
				</FinishedStep>
			{/if}
			<!-- Once the bouts end they leave one line in the step's facts, above the roll's: who won
			     how many dice, and how many were lost on a tie. Held back until the duel state has
			     loaded, or it would say "no dice" for everyone for a moment. -->
			{#if duelState != null && (duelRes.phase === 'roll' || duelRes.phase === 'done')}
				<BoutsLine {players} preparerID={plan.preparer_id} targetID={plan.target_player_id} {bouts} />
			{/if}
		{/snippet}
		{#snippet against()}against <PlayerName
				{players}
				id={plan.target_player_id}
			/>{#if duelRes.duelType === 'arms' || duelRes.duelType === 'wits'}{' '}· {duelRes.duelType === 'wits'
					? 'a trial of wits'
					: 'a duel of arms'}{/if}{/snippet}
		<TargetPlanDemandOverlay
			{plan}
			{plans}
			{players}
			{assets}
			{currentPlayerID}
			onPlansChanged={ctx.onPlansChanged}
			ownStakeLaid={myStakes.length > 0}
		/>

		<!-- The pairing is a set piece of the setup step: who faces whom, by the peers who
		     fight. It is drawn once, before the stakes; later steps name who they mean. The
		     plan's own preparation line says who it was prepared against. -->
		{#if body === 'setup'}
			<SetPiece
				{players}
				a={{ playerID: plan.preparer_id, peer: duelerOf(assets, plan.preparer_id, duelRes.prepChampID)?.name ?? null }}
				b={{
					playerID: plan.target_player_id,
					peer: duelerOf(assets, plan.target_player_id, duelRes.targChampID)?.name ?? null,
				}}
				connector="faces"
				label="The pairing"
			/>
		{/if}

		<!-- Until the dice land: the difficulty (the challenged player's esteem, drawn from the hard end; on a
		     mar it is how many of the loser's stakes change hands, so it is worth knowing
		     before staking), and what a make and a mar do. -->
		{#if diceNotYetLanded(plan, ctx) && duelRes.phase !== 'done'}
			<PlanDifficulty {plan} {ctx} />
			<!-- Two explainers, one under the other: what can happen, and (in the bouts) how a bout works. -->
			<div class="explainers">
				<Buffet tabs={DUEL_BUFFET} />
				{#if duelRes.phase === 'bouts'}<BoutExplainer planID={plan.id} />{/if}
			</div>
		{/if}

		{#if body === ''}
			<!-- The Make Demands winner is settling who the preparer duels, before the first step: the
			     who-line says it ("Waiting on sol ☞ demanded from ravi"), so no sentence does. -->
		{:else if body === 'setup'}
			{@const viewerStakes = ctx.copy ? stakes.filter((s) => s.player_id === viewerOf(ctx)) : []}
			<SetupPhase
				bind:this={setupPhase}
				{plan}
				{duelRes}
				{players}
				{assets}
				{currentPlayerID}
				{amParticipant}
				{amPreparer}
				{amTarget}
				{myEsteemRank}
				{myStakes}
				{onPlansChanged}
				onRefresh={refreshDuelState}
			/>
			<!-- The viewer's own blind stake, settled, beside the copy of the duellist still to stake (their
			     own payload: the server shows a stake to its owner only). -->
			{#if viewerStakes.length > 0}
				<OwnSettled>You've staked {viewerStakes.length} asset{viewerStakes.length === 1 ? '' : 's'}.</OwnSettled>
			{/if}
		{:else if body === 'bouts'}
			<BoutsPhase
				bind:this={boutsPhase}
				{plan}
				{duelRes}
				{players}
				{assets}
				{currentPlayerID}
				viewerID={viewerOf(ctx)}
				{amParticipant}
				{preparerStakes}
				{targetStakes}
				{bouts}
				{myUnresolvedStakes}
				{onPlansChanged}
				onRefresh={refreshDuelState}
			/>
		{:else if body === 'roll'}
			<RollPhase
				bind:this={rollPhase}
				{plan}
				{plans}
				{duelRes}
				{players}
				{assets}
				{currentPlayerID}
				{stakes}
				{activeRoll}
				{rollOutcome}
				{onPlansChanged}
			/>
		{:else if body === 'done'}
			<!-- The duel resolves itself the moment the stakes are claimed
			     (pduelHandler.AutoCompleteAfterChoice), so this is a brief
			     terminal state, not a gate. There was a "Complete plan" button
			     here and it landed on the PREPARER — including when the
			     preparer was the one who just lost. -->
			<div class="complete-section">
				<p class="choices-applied">Duel complete. All staked assets are leveraged.</p>
			</div>
		{:else}
			<p class="ft-prompt muted">Phase: {duelRes.phase || '(unknown)'}</p>
		{/if}
	</ResolvingCard>
{/if}

<style>
	/* The two explainer rows sit together, with no group gap between them. */
	.explainers {
		display: flex;
		flex-direction: column;
	}
	/* The stakes line wears the peer icon in the step's faint mark slot: its own ink,
	   not AssetTypeIcon's --color-text. */
	.stakes-mark :global(.type-icon) {
		color: inherit;
	}
</style>
