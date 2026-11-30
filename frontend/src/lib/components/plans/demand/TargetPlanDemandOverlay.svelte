<!-- TargetPlanDemandOverlay.svelte
  Cross-cutting Stage 4 UI rendered at the top of every per-plan resolve view
  (except Make Demands itself and Make War, which can't be a demand target).

  When a resolved+made Make Demands plan targets the rendered plan, this
  component:
   - Surfaces the four draft winners as a banner.
   - Renders the keep_or_change_target retarget picker for that winner.
   - Renders the control_leverage picker for that winner.
   - Notes the keep_assets winner (display-only — backend routing).
   - Exposes controlLeverageWinnerID via a bindable prop. Who makes the preparer's
     choices is not exposed: a panel asks `planActors` (../shared) itself.

  Self-contained: discovers the demand from the plans list and decodes
  winners from the demand's resolution_data — no extra fetches.
-->
<script lang="ts">
	import PlayerName from '$lib/components/shared/PlayerName.svelte';
	import '$lib/components/shared/actionButton.css';
	import LogMark from '../../LogMark.svelte';
	import { demandLeverage, demandRetarget, type Plan, type Player, type Asset } from '$lib/api';
	import { parseLiaiseData } from '$lib/plans/resolutionData/liaise';
	import { performStepsWording, TARGET_SLOT } from '$lib/plans/buffets';
	import {
		activeDemandAgainst, demandWinnersFromPlan, planActors,
		parseResolutionData, targetHasPreparerRoll, demandOptionInertReason, PLAN_SHORT,
		targetIsRetargetable, aimSettlesFirst, demandAimLocked, liaisePeersOf,
	} from '../shared';
	import { useActiveRoll } from './activeRollContext';
	import PlayerChips from '../PlayerChips.svelte';
	import CardPicker from '../CardPicker.svelte';
	import FormField from '../FormField.svelte';
	import ErrorText from '$lib/components/shared/ErrorText.svelte';
	import EndsNote from '../shared/EndsNote.svelte';

	interface Props {
		/** The plan being targeted (the resolve panel renders this). */
		plan: Plan;
		plans: Plan[];
		players: Player[];
		assets: Asset[];
		currentPlayerID: number | null;
		/** Bindable: parent uses this to hide the target preparer's own
		 *  leverage button (backend would 403). null when no winner exists. */
		controlLeverageWinnerID?: number | null;
		/** A duel only: the viewer has laid their own stake, so the aim is closed. (The
		 *  opponent's stake is hidden until both commit; the server knows it, and 409s.) */
		ownStakeLaid?: boolean;
	}

	let {
		plan, plans, players, assets, currentPlayerID, ownStakeLaid = false,
		controlLeverageWinnerID = $bindable(null),
	}: Props = $props();

	const demand = $derived(activeDemandAgainst(plan, plans));
	const winners = $derived(demand ? demandWinnersFromPlan(demand) : {});

	// Sync bindables out to the parent.
	$effect(() => { controlLeverageWinnerID = winners.control_leverage ?? null; });

	const amKeepOrChangeTargetWinner = $derived(
		currentPlayerID != null && winners.keep_or_change_target === currentPlayerID,
	);
	const amControlLeverageWinner = $derived(
		currentPlayerID != null && winners.control_leverage === currentPlayerID,
	);
	// Who makes the preparer's choices and who receives what they would gain: the one
	// helper every panel uses, so this banner and the panels' own lines cannot disagree.
	const actors = $derived(planActors(plan, plans));
	const amDecider = $derived(currentPlayerID != null && actors.deciderID === currentPlayerID);

	const draftComplete = $derived(
		demand != null
		&& winners.control_leverage != null
		&& winners.keep_or_change_target != null
		&& winners.keep_assets != null
		&& winners.perform_steps != null,
	);

	// Whether this target resolves through a roll of its own preparer's. When it
	// doesn't (Host Festivity, Propose Duel, Clandestinely Liaise) the
	// control_leverage option has nothing to attach to and the server refuses it —
	// the rules expect the four options to land unevenly, so say "dud" plainly
	// rather than offering a picker that 409s.
	const targetRolls = $derived(targetHasPreparerRoll(plan.plan_type));

	// The two pre-roll finalize flags, written on THIS plan's resolution_data by
	// /demand-leverage and /demand-retarget. Until each flips, its winner is
	// seeded unready and holds the roll open.
	const targetResData = $derived(parseResolutionData(plan));
	const leverageFinalized = $derived(targetResData.demand_leverage_finalized === true);
	const retargetFinalized = $derived(targetResData.demand_retarget_finalized === true);

	// Whether this plan's own roll has landed. The server refuses both forms
	// once it has (409), so they go with it. A roll that isn't in hand yet counts
	// as open: the retarget route also serves the window before the roll exists.
	const activeRoll = useActiveRoll();
	const ownRoll = $derived.by(() => {
		const r = activeRoll();
		return r != null && r.plan_id === plan.id ? r : null;
	});
	const rollClosed = $derived(ownRoll != null && ownRoll.outcome != null);
	const rollOpen = $derived(ownRoll != null && ownRoll.outcome == null);

	// A winner who is also the plan's preparer has no hand-off: the server never
	// holds the roll for them. They still get the retarget form (the route accepts
	// them, and it is their only way to re-aim), without the "roll waits" copy;
	// their own leverage goes through the ordinary leverage button, so no picker.
	const winnerIsPreparer = (id: number | null | undefined) => id === plan.preparer_id;
	const retargetable = $derived(targetIsRetargetable(plan.plan_type));
	const settlesFirst = $derived(aimSettlesFirst(plan.plan_type));
	// What the Make Demands winner holds up while they have not decided: the roll on a plan that
	// has one of the preparer's own, the plan's first step on a duel or liaison.
	const retargetHoldsRoll = $derived(
		retargetable && !settlesFirst && targetRolls
		&& !winnerIsPreparer(winners.keep_or_change_target),
	);
	const retargetHoldsPlan = $derived(
		settlesFirst && !winnerIsPreparer(winners.keep_or_change_target),
	);
	// A duel or liaison closes its aim for good once the Make Demands winner has settled it (or,
	// for a preparer who won it, once the first step has begun).
	const aimClosed = $derived(
		settlesFirst && (demandAimLocked(plan, ownStakeLaid)
			|| (retargetFinalized && !winnerIsPreparer(winners.keep_or_change_target))),
	);
	const showRetargetForm = $derived(
		amKeepOrChangeTargetWinner
		&& retargetable
		&& (plan.status === 'pending' || plan.status === 'resolving')
		&& !rollClosed
		&& !aimClosed,
	);
	const showLeverageForm = $derived(
		amControlLeverageWinner
		&& !winnerIsPreparer(winners.control_leverage)
		&& plan.status === 'resolving'
		&& !rollClosed
		// The route 409s with no open roll; a target with no roll of its own gets
		// the "dud" note instead of a picker, so it needs none.
		&& (!targetRolls || rollOpen),
	);
	// Seek Answers and Chronicle Histories give their preparer no assets, so
	// there is nothing for the keep_assets winner to take.
	const keepAssetsLive = $derived(demandOptionInertReason('keep_assets', plan.plan_type) == null);
	// The perform-steps sentence, the same one the option picker reads (buffets.ts). Its
	// preparer is named with PlayerName, and its subject is "You" or the Make Demands winner's name.
	const stepsWording = $derived(performStepsWording(plan.plan_type));

	// ── Retarget form ─────────────────────────────────────────────────────────

	let retargetPlayerID = $state<number | null>(null);
	let retargetAssetID = $state<number | null>(null);
	// A liaison is a meeting between two specific peers, so a re-aim also names the
	// new partner's. It starts as the current partner's, and clears when the partner changes.
	let retargetPeerID = $state<number | null>(null);
	let retargetBusy = $state(false);
	let retargetError = $state('');

	// Initialize retarget pickers to current values when the plan changes.
	let lastRetargetPlanID = $state<number | null>(null);
	$effect(() => {
		if (plan.id !== lastRetargetPlanID) {
			lastRetargetPlanID = plan.id;
			retargetPlayerID = plan.target_player_id;
			retargetAssetID = plan.target_asset_id;
			retargetPeerID = parseLiaiseData(plan).partner_peer_id ?? null;
		}
	});

	const isLiaise = $derived(plan.plan_type === 'clandestinely_liaise');
	/** Who a liaison can be re-aimed at: anyone but the preparer. */
	const liaisePartnerChoices = $derived(players.filter(p => p.id !== plan.preparer_id));
	const noPeerToBring = (p: Player) => liaisePeersOf(assets, p.id).length === 0;
	// Why a liaison can only be kept, when it can: mirrors the server's mdLiaiseReaimAllowed.
	const NOT_RESOLVING_REASON = 'This liaison can be re-aimed once it is resolving; until then it can only be kept.';
	// The reason is a key, not a sentence: one of the two names the preparer, so the markup writes it.
	const liaiseReaimBlocked = $derived.by((): 'not_resolving' | 'peer_gone' | null => {
		if (!isLiaise) return null;
		if (plan.status !== 'resolving') return 'not_resolving';
		const mine = parseLiaiseData(plan).preparer_peer_id;
		if (mine == null || !liaisePeersOf(assets, plan.preparer_id).some(a => a.id === mine)) {
			return 'peer_gone';
		}
		return null;
	});
	const unavailablePartners = $derived(isLiaise ? liaisePartnerChoices.filter(noPeerToBring) : []);
	const retargetPeers = $derived(
		isLiaise && retargetPlayerID != null ? liaisePeersOf(assets, retargetPlayerID) : [],
	);

	// Filter the asset picker by the currently-chosen target player. If no
	// player is chosen the asset list is hidden (re-aiming to a null player
	// means clearing the target entirely).
	const retargetCandidateAssets = $derived(
		retargetPlayerID == null
			? []
			: assets.filter(a => a.owner_id === retargetPlayerID && !a.is_destroyed),
	);

	function selectRetargetPlayer(p: Player) {
		if (retargetPlayerID === p.id) {
			retargetPlayerID = null;
			retargetAssetID = null;
			retargetPeerID = null;
		} else {
			retargetPlayerID = p.id;
			retargetPeerID = p.id === parseLiaiseData(plan).partner_id
				? (parseLiaiseData(plan).partner_peer_id ?? null)
				: null;
			// Clear asset on player change unless it already belongs to them.
			if (retargetAssetID != null) {
				const a = assets.find(x => x.id === retargetAssetID);
				if (!a || a.owner_id !== p.id) retargetAssetID = null;
			}
		}
	}

	// Both branches finalize: "keep" is as much a decision as re-aiming, and the
	// roll is held open until one of them lands (see demandRetarget's doc).
	async function submitRetarget(keep: boolean) {
		if (retargetBusy) return;
		retargetBusy = true; retargetError = '';
		try {
			await demandRetarget(plan.id, keep
				? { keep: true }
				: isLiaise
					? { target_player_id: retargetPlayerID, partner_peer_id: retargetPeerID }
					: { target_player_id: retargetPlayerID, target_asset_id: retargetAssetID });
		} catch (e) {
			retargetError = e instanceof Error ? e.message : 'Could not settle this plan’s target.';
		} finally { retargetBusy = false; }
	}

	// ── Leverage picker ───────────────────────────────────────────────────────
	// The control_leverage winner picks how many of the target preparer's
	// non-destroyed assets are leveraged onto the target plan's roll. The
	// backend silently skips assets already on the roll, so we don't need to
	// fetch the roll to filter — show all of the target preparer's intact
	// assets. Unsupported (no open roll, plan resolved, etc.) → backend 409.
	//
	// ZERO IS A REAL SUBMISSION, not an empty form: "none of them do, possibly
	// guaranteeing its failure" is one of the two outcomes the rules single out
	// as the most dramatic. So the finalize button always renders and is never
	// disabled at zero — including when the preparer has no intact assets at all,
	// where finalizing is the only way to stop holding the roll open.

	let selectedLeverageIDs = $state<number[]>([]);
	let leverageBusy = $state(false);
	let leverageError = $state('');

	const leverageableTargetAssets = $derived(
		assets.filter(a => a.owner_id === plan.preparer_id && !a.is_destroyed),
	);

	async function submitLeverage() {
		if (leverageBusy) return;
		leverageBusy = true; leverageError = '';
		try {
			await demandLeverage(plan.id, selectedLeverageIDs);
			selectedLeverageIDs = [];
		} catch (e) {
			leverageError = e instanceof Error ? e.message : 'Could not leverage assets.';
		} finally { leverageBusy = false; }
	}
</script>

{#if demand && draftComplete}
	<!-- A target-plan name in a sentence from buffets.ts: the preparer's name is a PlayerName,
	     the rest of the text is plain. -->
	{#snippet namedPreparer(text: string)}
		{#each text.split(TARGET_SLOT) as part, i (i)}{#if i > 0}<PlayerName {players} id={plan.preparer_id} />{/if}{part}{/each}
	{/snippet}
	<div class="step-groups">
		<!-- What the demand does to this plan: plain rules, so no box and no colour. -->
		<div class="demand-summary">
			<p class="choices-header demand-banner-header">
				<span class="demand-mark" aria-hidden="true"><LogMark family="demand" /></span>
				<span>Demand from <PlayerName {players} id={demand.preparer_id} /></span>
			</p>
			<ul class="demand-winners">
				{#if actors.deciderID !== plan.preparer_id}
					<li>
						{#if amDecider}You{:else}<PlayerName {players} id={actors.deciderID} />{/if}
						will {@render namedPreparer(stepsWording.lead)}.
						{#if stepsWording.notes}{@render namedPreparer(stepsWording.notes)}{/if}
					</li>
				{/if}
				{#if keepAssetsLive && actors.recipientID !== plan.preparer_id}
					<li>
						Any assets this plan would have given
						<PlayerName {players} id={plan.preparer_id} />
						go to <PlayerName {players} id={actors.recipientID} /> instead.
					</li>
				{/if}
				{#if winners.control_leverage != null && winners.control_leverage !== plan.preparer_id}
					<li>
						{#if targetRolls}
							<PlayerName {players} id={winners.control_leverage} />
							controls leverage of <PlayerName {players} id={plan.preparer_id} />'s
							assets on this plan's roll.
						{:else}
							<PlayerName {players} id={winners.control_leverage} />
							drew leverage control, but {PLAN_SHORT[plan.plan_type]} has no roll
							of its own — that option had no effect here.
						{/if}
					</li>
				{/if}
				{#if winners.keep_or_change_target != null && winners.keep_or_change_target !== plan.preparer_id}
					<li>
						{#if !retargetable}
							<PlayerName {players} id={winners.keep_or_change_target} />
							drew the choice to keep or change a plan's target, but
							{PLAN_SHORT[plan.plan_type]} isn't aimed at anything a demand could
							redirect — that option had no effect here.
						{:else}
							<PlayerName {players} id={winners.keep_or_change_target} />
							decides whether this plan keeps or changes its target{retargetHoldsRoll
								&& !retargetFinalized && !rollClosed
								? ', and the roll waits until they say'
								: retargetHoldsPlan && !retargetFinalized && !aimClosed
									? ', and the plan waits until they say'
									: ''}.
						{/if}
					</li>
				{/if}
			</ul>
		</div>

		<!-- ── Retarget picker ─────────────────────────────────────────── -->
		{#if showRetargetForm}
			<div class="demand-form">
				<p class="choices-header">This plan's target</p>
				{#if retargetFinalized}
					<p class="choices-note">
						You've settled where this plan is aimed{retargetHoldsRoll
							? ' — the roll is no longer held for you'
							: ''}. You may still adjust it until {targetRolls
							? 'the dice land'
							: 'the plan begins'}.
					</p>
				{:else}
					<p class="choices-note">
						Keeping the target is as much your call as re-aiming it — but the
						table needs to hear which{retargetHoldsRoll ? ', so the roll waits on you' : retargetHoldsPlan ? ', so the plan waits on you before its first step' : ' you choose'}.
					</p>
				{/if}
				{#if retargetError}<ErrorText message={retargetError} variant="panel" />{/if}
				<FormField label={isLiaise ? 'Who they meet' : 'Target player'}>
					<PlayerChips
						players={isLiaise ? liaisePartnerChoices : players}
						isActive={(p) => retargetPlayerID === p.id}
						isDisabled={isLiaise ? noPeerToBring : undefined}
						onSelect={selectRetargetPlayer}
					/>
				</FormField>
				{#if liaiseReaimBlocked}
					<p class="choices-note">
						{#if liaiseReaimBlocked === 'not_resolving'}
							{NOT_RESOLVING_REASON}
						{:else}
							<PlayerName {players} id={plan.preparer_id} />'s own meeting peer is gone, so this liaison can only be kept.
						{/if}
					</p>
				{/if}
				{#each unavailablePartners as p (p.id)}
					<p class="choices-note muted">
						<PlayerName player={p} /> is unavailable: they have no peer left to bring to the meeting.
					</p>
				{/each}

				{#if isLiaise}
					{#if retargetPlayerID != null}
						{#snippet peerLabel()}The peer <PlayerName {players} id={retargetPlayerID} /> brings{/snippet}
						<CardPicker
							label={peerLabel}
							items={retargetPeers}
							{players}
							emptyMessage="This player has no peer to bring."
							selected={retargetPeerID}
							onSelect={(id) => (retargetPeerID = id)}
						/>
					{/if}
				{:else if retargetPlayerID != null}
					<CardPicker
						label="Target asset (optional)"
						items={retargetCandidateAssets}
						{players}
						emptyMessage="This player has no intact assets."
						selected={retargetAssetID}
						onSelect={(id) => (retargetAssetID = id)}
					/>
				{/if}

				<div class="step-actions stacking">
					<button class="action-btn primary" onclick={() => submitRetarget(false)}
						disabled={retargetBusy || (isLiaise && (liaiseReaimBlocked != null || retargetPlayerID == null || retargetPeerID == null))}>
						{retargetBusy ? '…' : 'Re-aim this plan'}
					</button>
					<button class="action-btn secondary" onclick={() => submitRetarget(true)}
						disabled={retargetBusy}>
						{retargetBusy ? '…' : 'Keep the current target'}
					</button>
				</div>
				<EndsNote show={!retargetFinalized && (retargetHoldsRoll || retargetHoldsPlan)}
					text={retargetHoldsRoll
						? 'Submitting releases your hold on the roll. You can still adjust the target until the dice land.'
						: 'Submitting releases your hold: the plan can begin its first step.'} />
			</div>
		{/if}

		<!-- ── Leverage picker ─────────────────────────────────────────── -->
		{#if showLeverageForm}
			<div class="demand-form">
				<p class="choices-header">Leverage on the roll</p>
				{#if !targetRolls}
					<!-- D7: nothing of the preparer's to leverage into. The rules expect
					     the four options to land unevenly, so name the dud instead of
					     offering a picker the server would refuse. -->
					<p class="choices-note">
						{PLAN_SHORT[plan.plan_type]} resolves without a roll of
						<PlayerName {players} id={plan.preparer_id} />'s own, so there is nothing
						here to leverage. This option drew a dud.
					</p>
				{:else}
					{#if leverageFinalized}
						<p class="choices-note">
							Your leverage decision is in — the roll is no longer held for you.
						</p>
					{:else}
						<p class="choices-note">
							Commit as much or as little of <PlayerName {players} id={plan.preparer_id} />'s
							assets as you like. Leveraging none is a real move: it can guarantee the roll fails.
						</p>
					{/if}
					{#if leverageError}<ErrorText message={leverageError} variant="panel" />{/if}
					<CardPicker
						label="Pick any number of assets"
						items={leverageableTargetAssets}
						{players}
						emptyMessage="No leverageable assets on the target preparer."
						ownerLabel={(a) => a.is_leveraged ? 'already leveraged' : undefined}
						multi
						selectedMulti={selectedLeverageIDs}
						onSelectMulti={(ids) => (selectedLeverageIDs = ids)}
					/>
					<div class="step-actions stacking">
						<button class="action-btn primary" onclick={submitLeverage} disabled={leverageBusy}>
							{#if leverageBusy}
								…
							{:else if selectedLeverageIDs.length === 0}
								Leverage none — let the roll fail
							{:else}
								Leverage {selectedLeverageIDs.length} asset{selectedLeverageIDs.length === 1 ? '' : 's'}
							{/if}
						</button>
					</div>
					<EndsNote show={!leverageFinalized}
						text="Submitting settles your leverage. Any other hold on the roll, and everyone readying, are separate." />
				{/if}
			</div>
		{/if}
	</div>
{/if}

<style>
	.demand-summary {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}
	/* The sub-heading names the demand, with the demand's own mark (the log's) in front. */
	.demand-banner-header {
		display: flex;
		align-items: flex-start;
		gap: var(--space-2);
	}
	.demand-mark {
		display: flex;
		align-items: center;
		flex: none;
		height: 1lh;
		color: var(--color-text-secondary);
	}
	.demand-mark :global(svg) {
		display: block;
		width: 16px;
		height: 16px;
	}
	/* What the demand does is a statement of the rules, so it is plain secondary text. */
	.demand-winners {
		margin: 0;
		padding-left: var(--space-5);
		font-size: var(--text-small);
		line-height: 1.4;
		color: var(--color-text-secondary);
	}
	.demand-winners li + li { margin-top: var(--space-2); }

	.demand-form {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}
</style>
