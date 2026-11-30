<!-- ProposeDecreePanel.svelte
  Prep + resolve UI for Propose Decree (Tier 2, Power).

  Prep: notes (the decree text).

  Resolve has three phases:
    1. Council meeting — no dice roll yet. The preparer finalizes the decree's
       text and opens the debate (posting the proposed law to the chat).
       Eligible players (ranked BELOW the preparer on power) leverage one asset
       to join, or decline; this can happen before or during the debate. The
       signatory (highest-power council member; the preparer by default) can
       close the debate and call the roll only once it's open AND every eligible
       player has decided.
    2. Rolling — dice play out.
    3. Post-roll — passing the decree is automatic: the outcome carries no
       decision, so the server records it the instant the roll resolves
       (pdHandler.AutoApplyChoiceOnRoll) and the law-writing sub-flow opens with
       no "pass" click. On a mar the council then amends the body in turn (lowest
       power first). Finally the signatory places the addendum, which ENACTS the
       law; the preparer completes (and, on a make, names the resource created).

  The law goes into effect WITH its addendum, so the law row is created
  server-side only when set-addendum is submitted — not at make-choice. On a
  make the resource asset is created at that same enactment step.
-->
<script lang="ts">
	import PlayerNames from '$lib/components/shared/PlayerNames.svelte';
	import PlayerName from '$lib/components/shared/PlayerName.svelte';
	import { onDestroy } from 'svelte';
	import './planPanel.css';
	import {
		preparePlan,
		startDebate, joinCouncil, declineCouncil, callRoll, setAddendum, amendDecree, skipAmend, enactLaw,
		type Plan, type Asset, type Player, type Ranking, type DiceRoll,
	} from '$lib/api';
	import { TEXT_LIMITS } from '$lib/textLimits';
	import ResolvingCard from './ResolvingCard.svelte';
	import CardPicker from './CardPicker.svelte';
	import AssetCreationForm from '../AssetCreationForm.svelte';
	import TargetPlanDemandOverlay from './demand/TargetPlanDemandOverlay.svelte';
	import EndsNote from './shared/EndsNote.svelte';
	import PlanDifficulty from './shared/PlanDifficulty.svelte';
	import { diceNotYetLanded } from '$lib/plans/difficulty';
	import Buffet from './shared/Buffet.svelte';
	import { DECREE_BUFFET } from '$lib/plans/buffets';
	import { playerName, parseResolutionData, ownerUnleveragedAssets, resolutionActorID, planActors } from './shared';

	import type { PlanPanelProps } from './types';
	import QuotedText from './shared/QuotedText.svelte';
	import ErrorText from '$lib/components/shared/ErrorText.svelte';
	import Chip from '$lib/components/shared/Chip.svelte';

	let { ctx, plan = null, mode }: PlanPanelProps = $props();

	const gameID = $derived(ctx.gameID);
	const assets = $derived(ctx.assets);
	const players = $derived(ctx.players);
	const rankings = $derived(ctx.rankings);
	const currentPlayerID = $derived(ctx.currentPlayerID);
	const plans = $derived(ctx.plans);
	const rollActive = $derived(ctx.rollActive);
	const rollOutcome = $derived(ctx.rollOutcome);
	const onRollCreated = $derived(ctx.onRollCreated);
	const onPlansChanged = $derived(ctx.onPlansChanged);
	const onPlanPrepared = $derived(ctx.onPlanPrepared);

	// Prep-draft mirroring (Layer 2). Non-focus viewers read inputs from
	// the broadcast draft; focus emits a snapshot on every change.
	const readOnly = $derived(ctx.readOnly);
	const prepDraft = $derived(ctx.prepDraft as { notes?: string } | null);

	// The preparer resolves their own plan; the perform_steps demand winner may
	// drive the choice in their place.
	const isPreparer = $derived(plan != null && currentPlayerID === plan.preparer_id);
	// Post-roll steps belong to the perform_steps winner when one holds the plan,
	// else the preparer (mirrors the server's actsForPreparer). Pre-roll steps
	// stay on isPreparer: perform_steps is post-roll only.
	const amChoiceActor = $derived(
		plan != null && currentPlayerID != null
			&& currentPlayerID === resolutionActorID(plan, plans),
	);

	// Who the resource the law creates goes to: the preparer, or a keep_assets winner
	// in their place (the server's pdCreateLawAsset). The enacting stand-in is not it.
	const recipientID = $derived(plan ? planActors(plan, plans).recipientID : null);

	// ── Prep ─────────────────────────────────────────────────────────────────
	let prepNotes = $state('');
	let prepBusy = $state(false);
	let prepError = $state('');

	async function submitPrep() {
		if (prepBusy) return;
		if (!prepNotes.trim()) { prepError = 'Write the decree.'; return; }
		prepBusy = true; prepError = '';
		try {
			await preparePlan(gameID, {
				plan_type: 'propose_decree',
				preparation_notes: prepNotes.trim(),
			});
			prepNotes = '';
			onPlanPrepared();
		} catch (e) {
			prepError = e instanceof Error ? e.message : 'Could not prepare plan.';
		} finally { prepBusy = false; }
	}

	// Mirror the focus player's draft into local state when read-only,
	// and debounce-broadcast our own snapshot when editing.
	$effect(() => {
		if (!readOnly) return;
		prepNotes = prepDraft?.notes ?? '';
	});
	let emitTimer: ReturnType<typeof setTimeout> | null = null;
	$effect(() => {
		if (readOnly || mode !== 'prep') return;
		void prepNotes;
		if (emitTimer) clearTimeout(emitTimer);
		emitTimer = setTimeout(() => {
			emitTimer = null;
			ctx.emitPrepDraft({ notes: prepNotes });
		}, 150);
	});
	onDestroy(() => { if (emitTimer) clearTimeout(emitTimer); });

	// ── Resolve: decoded state ───────────────────────────────────────────────
	type PDState = {
		signatoryID: number | null;
		council: number[];
		declined: number[];
		debateStarted: boolean;
		outcome: string;
		addendum: string;
		addendumConnector: string;
		addendumPlaced: boolean;
		amendmentOrder: number[];
		amendedBy: number[];
		lawID: number | null;
		lawText: string;
		resourceAssetID: number | null;
	};
	const pdState = $derived.by<PDState>(() => {
		const rd = parseResolutionData(plan).propose_decree ?? {};
		return {
			signatoryID: rd.signatory_id ?? null,
			council: rd.signatory_player_ids ?? [],
			declined: rd.declined_player_ids ?? [],
			debateStarted: rd.debate_started ?? false,
			outcome: rd.outcome ?? '',
			addendum: rd.addendum ?? '',
			addendumConnector: rd.addendum_connector ?? '',
			addendumPlaced: rd.addendum_placed ?? false,
			amendmentOrder: rd.amendment_order ?? [],
			amendedBy: rd.amended_by ?? [],
			lawID: rd.law_id ?? null,
			lawText: rd.law_text ?? '',
			resourceAssetID: rd.resource_asset_id ?? null,
		};
	});

	// Next council member who must amend the marred law (0 / null = none left).
	const nextAmender = $derived.by<number | null>(() => {
		for (const id of pdState.amendmentOrder) {
			if (!pdState.amendedBy.includes(id)) return id;
		}
		return null;
	});
	const amendmentsRemaining = $derived(
		pdState.amendmentOrder.filter(id => !pdState.amendedBy.includes(id)).length,
	);
	const myAmendTurn = $derived(currentPlayerID != null && nextAmender === currentPlayerID);

	function powerRank(playerID: number | null): number | null {
		if (playerID == null) return null;
		const r = rankings.find(x => x.category === 'power' && x.player_id === playerID);
		return r?.rank ?? null;
	}

	const preparerRank = $derived(plan ? powerRank(plan.preparer_id) : null);
	const myRank = $derived(powerRank(currentPlayerID));
	const amMember = $derived(
		currentPlayerID != null && pdState.council.includes(currentPlayerID)
	);
	const amSignatory = $derived(
		currentPlayerID != null && pdState.signatoryID === currentPlayerID
	);
	// The addendum is a post-roll step: when the signatory is the preparer, a
	// perform_steps winner places it instead (the server's pdSetAddendumHandler
	// uses actsForPreparer then); a third-party signatory is unchanged.
	const addendumActorID = $derived(
		plan && pdState.signatoryID === plan.preparer_id
			? resolutionActorID(plan, plans)
			: pdState.signatoryID,
	);
	const amAddendumActor = $derived(
		currentPlayerID != null && addendumActorID === currentPlayerID,
	);
	const amDeclined = $derived(
		currentPlayerID != null && pdState.declined.includes(currentPlayerID)
	);
	// Eligible to decide (join or decline): the "other players" — those ranked
	// BELOW the preparer on power (higher rank number). The Monarch and everyone
	// above the preparer are already auto-seated for free, so they never decide.
	const eligibleToDecide = $derived.by(() => {
		if (!plan || currentPlayerID == null) return false;
		if (myRank == null || preparerRank == null) return false;
		return myRank > preparerRank;
	});
	// Still owes a decision: eligible, and has neither joined nor declined.
	const canDecide = $derived(eligibleToDecide && !amMember && !amDeclined);

	// Eligible players (ranked below the preparer) who have not yet joined or
	// declined — the council can't be closed until this is empty. Auto-seated
	// members (Monarch, higher-power players) are already in council, so
	// excluding the council list keeps them out without needing the monarch here.
	const pendingDeciderIDs = $derived.by<number[]>(() => {
		if (preparerRank == null) return [];
		return players
			.filter(p => {
				const r = powerRank(p.id);
				return r != null && r > preparerRank
					&& !pdState.council.includes(p.id)
					&& !pdState.declined.includes(p.id);
			})
			.map(p => p.id);
	});

	const myUnleveragedAssets = $derived(ownerUnleveragedAssets(assets, currentPlayerID));

	// Has the signatory called the roll yet? We treat the presence of the
	// roll (rollActive or rollOutcome set) as the council being closed.
	const councilClosed = $derived(rollActive || rollOutcome != null);
	// make-choice ("pass the decree") records the outcome and opens the
	// law-writing sub-flow (amendments, then the addendum). The law is only
	// ENACTED — its row created, law_id set — once the addendum is placed.
	const outcomeApplied = $derived(pdState.outcome !== '');
	const lawEnacted = $derived(pdState.lawID != null);
	const debateStarted = $derived(pdState.debateStarted);

	// ── Start the debate (preparer finalizes the text) ────────────────────────
	// A textbox pre-populated with the drafted decree; the preparer edits it as
	// desired, then opens the debate (which posts the proposed law to the chat).
	let debateDraft = $state('');
	let debateDraftSeeded = $state<number | null>(null);
	$effect(() => {
		if (!plan || debateStarted) return;
		if (debateDraftSeeded !== plan.id) {
			debateDraft = pdState.lawText || (plan.preparation_notes ?? '');
			debateDraftSeeded = plan.id;
		}
	});
	let debateBusy = $state(false);
	async function submitStartDebate(p: Plan) {
		if (debateBusy || !debateDraft.trim()) return;
		debateBusy = true; resError = '';
		try {
			await startDebate(p.id, debateDraft.trim());
			onPlansChanged();
		} catch (e) {
			resError = e instanceof Error ? e.message : 'Could not open the debate.';
		} finally { debateBusy = false; }
	}

	// ── Join / decline council ────────────────────────────────────────────────
	// Exactly one asset may be leveraged to take a seat; more can be leveraged
	// once the roll is open, so the picker is capped at one.
	let selectedAssetIDs = $state<number[]>([]);
	let joinBusy = $state(false);
	let resError = $state('');

	async function submitJoin(p: Plan) {
		if (joinBusy || selectedAssetIDs.length !== 1) return;
		joinBusy = true; resError = '';
		try {
			await joinCouncil(p.id, selectedAssetIDs);
			selectedAssetIDs = [];
			onPlansChanged();
		} catch (e) {
			resError = e instanceof Error ? e.message : 'Could not join council.';
		} finally { joinBusy = false; }
	}

	async function submitDecline(p: Plan) {
		if (joinBusy) return;
		joinBusy = true; resError = '';
		try {
			await declineCouncil(p.id);
			selectedAssetIDs = [];
			onPlansChanged();
		} catch (e) {
			resError = e instanceof Error ? e.message : 'Could not decline.';
		} finally { joinBusy = false; }
	}

	// ── Call the roll ────────────────────────────────────────────────────────
	let callBusy = $state(false);
	async function submitCallRoll(p: Plan) {
		if (callBusy) return;
		callBusy = true; resError = '';
		try {
			const res = await callRoll(p.id);
			if (res.roll) onRollCreated(res.roll);
			onPlansChanged();
		} catch (e) {
			resError = e instanceof Error ? e.message : 'Could not call the roll.';
		} finally { callBusy = false; }
	}

	// Passing the decree is no longer a manual step: the outcome carries no
	// decision (it's whatever the roll says), so the server records it the instant
	// the roll resolves (pdHandler.AutoApplyChoiceOnRoll) and the law-writing
	// sub-flow below opens automatically. See ProposeDecreePanel's header comment.

	// ── Amend (mar, current amender) ─────────────────────────────────────────
	let amendDraft = $state('');
	let amendBusy = $state(false);
	let amendSeededFor = $state<number | null>(null);
	// Seed the amend editor with the current law body when it becomes my turn.
	$effect(() => {
		if (myAmendTurn && amendSeededFor !== plan?.id) {
			amendDraft = pdState.lawText;
			amendSeededFor = plan?.id ?? null;
		}
	});
	async function submitAmend(p: Plan) {
		if (amendBusy || !amendDraft.trim()) return;
		amendBusy = true; resError = '';
		try {
			await amendDecree(p.id, amendDraft.trim());
			amendSeededFor = null;
			onPlansChanged();
		} catch (e) {
			resError = e instanceof Error ? e.message : 'Could not amend the decree.';
		} finally { amendBusy = false; }
	}
	async function submitSkipAmend(p: Plan) {
		if (amendBusy) return;
		amendBusy = true; resError = '';
		try {
			await skipAmend(p.id);
			amendSeededFor = null;
			onPlansChanged();
		} catch (e) {
			resError = e instanceof Error ? e.message : 'Could not skip your amendment.';
		} finally { amendBusy = false; }
	}

	// ── Addendum ─────────────────────────────────────────────────────────────
	let addendumDraft = $state('');
	let addendumConnector = $state<'and' | 'but'>('and');
	let addendumBusy = $state(false);
	let lastPlanID = $state<number | null>(null);
	$effect(() => {
		if (plan && plan.id !== lastPlanID) {
			lastPlanID = plan.id;
			addendumDraft = pdState.addendum;
			if (pdState.addendumConnector === 'but') addendumConnector = 'but';
			selectedAssetIDs = [];
		}
	});
	async function submitAddendum(p: Plan) {
		if (addendumBusy || !addendumDraft.trim()) return;
		addendumBusy = true; resError = '';
		try {
			const text = addendumDraft.trim();
			await setAddendum(p.id, text, addendumConnector);
			onPlansChanged();
		} catch (e) {
			resError = e instanceof Error ? e.message : 'Could not place addendum.';
		} finally { addendumBusy = false; }
	}

	// ── Enact the law (preparer; terminal action) ────────────────────────────
	// After the signatory's addendum, the preparer enacts: this writes the law
	// and, on a make, creates the resource asset under the name authored here (one
	// transaction — the asset never exists unnamed). The plan auto-resolves.
	const awaitingEnact = $derived(outcomeApplied && pdState.addendumPlaced && !lawEnacted);
	const isMakeEnact = $derived(rollOutcome === 'make');
	let resourceName = $state('');
	let resourceMarginalia = $state('');
	let enactBusy = $state(false);
	async function submitEnact(p: Plan) {
		if (enactBusy) return;
		if (isMakeEnact && (!resourceName.trim() || !resourceMarginalia.trim())) {
			resError = `Name the resource ${isPreparer ? 'your' : 'the'} decree creates, with one marginalia.`;
			return;
		}
		enactBusy = true; resError = '';
		try {
			await enactLaw(
				p.id,
				isMakeEnact ? resourceName.trim() : undefined,
				isMakeEnact ? [resourceMarginalia.trim()] : undefined,
			);
			resourceName = '';
			resourceMarginalia = '';
			onPlansChanged();
		} catch (e) {
			resError = e instanceof Error ? e.message : 'Could not enact the law.';
		} finally { enactBusy = false; }
	}
</script>

{#if mode === 'prep'}
	<fieldset class="plan-form-fieldset" disabled={readOnly}>
		<div class="plan-form">
			{#if prepError}<ErrorText message={prepError} variant="panel" />{/if}
			<label class="form-label">
				Decree
				<textarea rows={3} bind:value={prepNotes} class="form-textarea" maxlength={TEXT_LIMITS.NARRATIVE}
					placeholder="What law are you drafting?" required></textarea>
			</label>
			{#if !readOnly}
				<div class="form-actions">
					<button class="action-btn primary" onclick={submitPrep} disabled={prepBusy || !prepNotes.trim()}>
						{prepBusy ? '…' : 'Prepare Propose Decree'}
					</button>
				</div>
			{/if}
		</div>
	</fieldset>

{:else if plan}
	<ResolvingCard {plan} {players} error={resError}>
		<TargetPlanDemandOverlay {plan} {plans} {players} {assets} {currentPlayerID} />

		<!-- Before the dice land (the council meeting, and the roll itself): how hard the
		     roll is, and what a make or a mar of the law does. After, the law-writing
		     steps say what is happening. -->
		{#if diceNotYetLanded(plan, ctx) && !outcomeApplied}
			<PlanDifficulty {plan} {ctx} />
			<Buffet tabs={DECREE_BUFFET} />
		{/if}

		<!-- Council roster (visible to all) ────────────────────────────── -->
		<div class="titled">
			<p class="choices-header">The council</p>
			{#if pdState.council.length === 0}
				<p class="choices-note muted">Something has gone wrong; try refreshing the page.</p>
			{:else}
				<ul class="council-list">
					{#each pdState.council as pid}
						<li>
							<PlayerName {players} id={pid} />{#if pid === pdState.signatoryID}{' '}· signatory{/if}
						</li>
					{/each}
				</ul>
			{/if}
			{#if pdState.declined.length > 0}
				<p class="choices-note muted">
					Declined: <PlayerNames {players} ids={pdState.declined} />
				</p>
			{/if}
		</div>

		<!-- Council phase: finalize text → debate → join/decline → call-roll ── -->
		{#if !councilClosed}
			<!-- Step 1: the preparer finalizes the decree and opens the debate. -->
			{#if !debateStarted}
				{#if isPreparer}
					<div class="plan-form">
						<div class="titled">
							<p class="choices-header">The decree</p>
							<p class="ft-prompt">
								Decide the text of the law you're proposing, then open the debate.
							</p>
						</div>
						<label class="form-label">
							<textarea rows={4} bind:value={debateDraft} class="form-textarea" maxlength={TEXT_LIMITS.LONG_TEXT}
								placeholder="The decree's text…"></textarea>
						</label>
						<button class="action-btn primary"
							onclick={() => submitStartDebate(plan)}
							disabled={debateBusy || !debateDraft.trim()}>
							{debateBusy ? '…' : 'Open the debate'}
						</button>
					</div>
				{:else}
					<p class="choices-note muted">
						<PlayerName {players} id={plan.preparer_id} /> is finalizing the decree…
					</p>
				{/if}
			{:else}
				<!-- Debate open: the proposed law under discussion, centred: it is what the step is
				     about (Round 6). -->
				<QuotedText text={pdState.lawText}>
					{#snippet label()}<PlayerName {players} id={plan.preparer_id} /> proposes{/snippet}
				</QuotedText>
			{/if}

			<!-- Join / decline — available while the council forms (before and
			     during the debate). -->
			{#if canDecide}
				<div class="plan-form">
					<div class="titled">
						<p class="choices-header">Join the council</p>
						<p class="ft-prompt">
							Leverage one of your assets to join the debate. It becomes a die you can
							use in the roll, to help or to interfere.
						</p>
					</div>
					<CardPicker
						label="Your un-leveraged assets"
						items={myUnleveragedAssets}
						{players}
						emptyMessage="You have no un-leveraged assets to offer — you can only decline."
						multi
						max={1}
						selectedMulti={selectedAssetIDs}
						onSelectMulti={(ids) => (selectedAssetIDs = ids)}
					/>
					<div class="form-actions">
						{#if myUnleveragedAssets.length > 0}
							<button class="action-btn primary"
								onclick={() => submitJoin(plan)}
								disabled={joinBusy || selectedAssetIDs.length !== 1}>
								{joinBusy ? '…' : 'Join'}
							</button>
						{/if}
						<button class="action-btn secondary"
							onclick={() => submitDecline(plan)}
							disabled={joinBusy}>
							{joinBusy ? '…' : 'Decline'}
						</button>
					</div>
				</div>
			{:else}
				{#if amDeclined}
					<p class="choices-note muted">
						You declined to join the council.
					</p>
				{:else if !amMember && currentPlayerID != null}
					<p class="choices-note muted">
						The Monarch and members with higher power than the decree proposer
						are already seated.
					</p>
				{/if}

				<!-- Everyone who is not deciding sees each pending decider's picker, greyed out and
				     inert, in the third person: the same cards that player picks from, their own
				     un-leveraged assets, which every client holds. A player who still owes the
				     decision has the live picker above and is shown no one else's. The
				     explanation is said once, under the first. -->
				{#each pendingDeciderIDs as pid, i (pid)}
					{@const who = playerName(players, pid)}
					<div class="plan-form">
						<div class="titled">
							<p class="choices-header"><PlayerName {players} id={pid} /> may join</p>
							{#if i === 0}
								<p class="ft-prompt">
									They may leverage one of their assets to join the debate, or decline. It
									becomes a die they can use in the roll, to help or to interfere.
								</p>
							{/if}
						</div>
						<fieldset class="resolve-mirror-wrap resolve-mirror" disabled>
							<CardPicker
								label="Their un-leveraged assets"
								items={ownerUnleveragedAssets(assets, pid)}
								{players}
								emptyMessage="{who} has no un-leveraged assets to offer, so can only decline."
								selected={null}
								readOnly
							/>
						</fieldset>
					</div>
				{/each}
			{/if}

			<!-- Step 4: the signatory closes the debate (only once it's open and
			     every eligible player has decided). -->
			{#if amSignatory && debateStarted}
				<div class="plan-form">
					{#if pendingDeciderIDs.length === 0}
						<p class="ft-prompt">
							The council is final. Discuss the decree in the chat, then call for the roll.
						</p>
					{/if}
					<button class="action-btn primary"
						onclick={() => submitCallRoll(plan)}
						disabled={callBusy || pendingDeciderIDs.length > 0}>
						{callBusy ? '…' : 'End the debate'}
					</button>
					<EndsNote text="This ends the debate and opens the dice roll for the council." />
				</div>
			{/if}

		<!-- Passing the decree is automatic (the outcome is whatever the dice say), so
		     there's no gate between the roll and the law-writing sub-flow below: the
		     server records it as the dice land. While they are out the roll is the
		     open step and carries its own heading; the moment after is too short to
		     say anything about. -->

		<!-- Decree passed: (mar) amendments → addendum (enacts) → complete ──── -->
		{:else if outcomeApplied}
			{@const amendmentsDone = amendmentsRemaining === 0}
			<div class="complete-section">
				<!-- The roll's result is a finished line above ("Rolled MAKE"), and the heading
				     names the step, so neither is said again here. The law is the text the step
				     is about: centred, live (it reflects each amendment so far). -->
				<QuotedText text={pdState.lawText}
					then={pdState.addendumPlaced && pdState.addendum ? { connector: pdState.addendumConnector, text: pdState.addendum } : null}>
					{#snippet label()}{lawEnacted ? 'The law, enacted' : 'The law'}{/snippet}
				</QuotedText>

				<!-- Mar amendment chain (sequential, lowest power first). -->
				{#if rollOutcome === 'mar' && !amendmentsDone}
					{#if myAmendTurn}
						<div class="plan-form">
							<p class="ft-prompt">
								Rewrite the law's text. The next council member amends your version.
							</p>
							<label class="form-label">
								<textarea rows={3} bind:value={amendDraft} class="form-textarea" maxlength={TEXT_LIMITS.LONG_TEXT}
									placeholder="The amended law…"></textarea>
							</label>
							<div class="form-actions">
								<button class="action-btn primary"
									onclick={() => submitAmend(plan)}
									disabled={amendBusy || !amendDraft.trim()}>
									{amendBusy ? '…' : 'Submit amendment'}
								</button>
								<button class="action-btn secondary"
									onclick={() => submitSkipAmend(plan)}
									disabled={amendBusy}>
									{amendBusy ? '…' : 'Leave unchanged'}
								</button>
							</div>
							<EndsNote show={amendmentsRemaining === 1}
								text="You are the last amender: amending or leaving it unchanged ends the amendments, and the signatory's addendum comes next." />
						</div>
					{:else}
						<p class="choices-note muted">
							The council is amending the law ({amendmentsRemaining} to go).
							{#if nextAmender != null}Next: <PlayerName {players} id={nextAmender} />.{/if}
						</p>
					{/if}
				{/if}

				<!-- Signatory's addendum (after amendments; required step, comes
				     immediately before the preparer enacts). -->
				{#if amendmentsDone && !pdState.addendumPlaced}
					{#if amAddendumActor}
						<div class="plan-form">
							<div class="titled">
								<p class="choices-header">The addendum</p>
								<p class="ft-prompt">
									Add your rider to the final law's text.
								</p>
							</div>
							<div class="chip-row">
								<Chip selected={addendumConnector === 'and'}
									onclick={() => (addendumConnector = 'and')}>and</Chip>
								<Chip selected={addendumConnector === 'but'}
									onclick={() => (addendumConnector = 'but')}>but</Chip>
							</div>
							<label class="form-label">
								<textarea rows={2} bind:value={addendumDraft} class="form-textarea" maxlength={TEXT_LIMITS.LONG_TEXT}
									placeholder='a simple phrase.'></textarea>
							</label>
							<button class="action-btn primary"
								onclick={() => submitAddendum(plan)}
								disabled={addendumBusy || !addendumDraft.trim()}>
								{addendumBusy ? '…' : 'Place addendum'}
							</button>
							<EndsNote>This places the addendum. <PlayerName {players} id={resolutionActorID(plan, plans)} /> enacts the law next.</EndsNote>
						</div>
					{/if}
				{/if}

				<!-- Enactment (preparer; terminal). The final law text is shown above,
				     so the preparer authors the resource with full context. -->
				{#if awaitingEnact}
					{#if amChoiceActor}
						<div class="plan-form">
							<p class="ft-prompt">
								{#if isMakeEnact}
									The law above takes effect. Name the resource it creates for
									{#if recipientID === currentPlayerID}you{:else}<PlayerName {players} id={recipientID} />{/if}.
								{:else}
									The law above takes effect (no resource on a mar).
								{/if}
							</p>
							{#if isMakeEnact}
								<AssetCreationForm
									{gameID}
									assetType="resource"
									bind:name={resourceName}
									bind:marginalia={resourceMarginalia}
									disabled={enactBusy}
									nameLabel="1 · Name the resource"
									marginaliaLabel="2 · First marginalia"
								/>
							{/if}
							<button class="action-btn primary"
								onclick={() => submitEnact(plan)}
								disabled={enactBusy || (isMakeEnact && (!resourceName.trim() || !resourceMarginalia.trim()))}>
								{enactBusy ? '…' : 'Enact the law'}
							</button>
							<EndsNote text="This is the last step: Propose Decree resolves when you enact the law." />
						</div>
					{/if}
				{/if}
			</div>
		{/if}

	</ResolvingCard>
{/if}

<style>
	/* A title and the text it introduces read as one block, so they sit close; the
	   step's groups sit a full gap apart. One mechanism for every such pair: wrap
	   them in this. */
	.titled {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
	}

	/* The council, one member per line. Plain text: nothing here is pressed. */
	.council-list {
		margin: 0;
		padding-left: var(--space-4);
		font-size: var(--text-small);
		color: var(--color-text-secondary);
	}
</style>
