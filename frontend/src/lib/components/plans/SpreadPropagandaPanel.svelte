<!-- SpreadPropagandaPanel.svelte
  Prep + resolve UI for the Spread Propaganda plan.
  Resolve flow: pre-roll narration → dice roll → make/mar choices → complete.
  The make's artifact step also carries a short narration of the changes society
  undergoes (book p.58) — one step, no extra gate.
-->
<script lang="ts">
	import PlayerName from '$lib/components/shared/PlayerName.svelte';
	import { onDestroy } from 'svelte';
	import './planPanel.css';
	import {
		preparePlan, makeChoice, completePlan, getRoll, castSpreadPropagandaRoll, declineCounterPropaganda,
		type Plan, type DiceRollDie,
	} from '$lib/api';
	import ResolvingCard from './ResolvingCard.svelte';
	import ChoicesApplied from './ChoicesApplied.svelte';
	import CardPicker from './CardPicker.svelte';
	import AssetCreationForm from '../AssetCreationForm.svelte';
	import PlayerChips from './PlayerChips.svelte';
	import TargetPlanDemandOverlay from './demand/TargetPlanDemandOverlay.svelte';
	import PreRollStep from './shared/PreRollStep.svelte';
	import {
		MAKE_OPTIONS, MAR_OPTIONS, choicesCommitted, parseResolutionData,
		breakableAssets, breaksAvailable, playersExcept, resolutionActorID,
	} from './shared';
	import { spGivePeer, spBreakSelf, createArtifact, forfeitSpreadPropagandaStep } from '$lib/api';
	import { destructionWarning } from '$lib/assetRisk';
	import { counterPropLine } from '$lib/plans/interference';
	import { playerSlot } from '$lib/slotText';
	import SlotText from '$lib/components/shared/SlotText.svelte';

	import type { PlanPanelProps } from './types';
	import { TEXT_LIMITS } from '$lib/textLimits';
	import QuotedText from './shared/QuotedText.svelte';
	import ErrorText from '$lib/components/shared/ErrorText.svelte';
	import Notice from '$lib/components/shared/Notice.svelte';
	import Stepper from './shared/Stepper.svelte';
	import EndsNote from './shared/EndsNote.svelte';
	import Buffet, { type BuffetTab } from './shared/Buffet.svelte';
	import PlanDifficulty from './shared/PlanDifficulty.svelte';
	import { diceNotYetLanded } from '$lib/plans/difficulty';

	// make and mar option keys don't overlap, so a completed choice list can
	// be labelled without knowing which outcome produced it.
	// Read-only "what can happen?" reference (shared Buffet).
	const BUFFET_TABS: BuffetTab[] = [
		{
			key: 'make', label: 'Make',
			opts: (MAKE_OPTIONS.spread_propaganda ?? []).map(o => ({ key: o.key, label: o.label })),
		},
		{
			key: 'mar', label: 'Mar', intro: 'Pick options equal to (difficulty − result), repeatable:',
			opts: (MAR_OPTIONS.spread_propaganda ?? []).map(o => ({ key: o.key, label: o.summary ?? o.label })),
		},
	];

	const SP_ALL_OPTIONS = [
		...(MAKE_OPTIONS.spread_propaganda ?? []),
		...(MAR_OPTIONS.spread_propaganda ?? []),
	];

	let { ctx, plan = null, mode }: PlanPanelProps = $props();

	const gameID = $derived(ctx.gameID);
	const assets = $derived(ctx.assets);
	const players = $derived(ctx.players);
	const rankings = $derived(ctx.rankings);
	const currentPlayerID = $derived(ctx.currentPlayerID);
	const plans = $derived(ctx.plans);
	const rollOutcome = $derived(ctx.rollOutcome);
	const activeRoll = $derived(ctx.activeRoll);
	const onPlansChanged = $derived(ctx.onPlansChanged);
	const onPlanPrepared = $derived(ctx.onPlanPrepared);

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

	// Prep state
	let prepNotes = $state('');
	let prepBusy = $state(false);
	let prepError = $state('');

	async function submitPrep() {
		if (prepBusy) return;
		if (!prepNotes.trim()) { prepError = 'Preparation notes are required.'; return; }
		prepBusy = true; prepError = '';
		try {
			await preparePlan(gameID, {
				plan_type: 'spread_propaganda',
				preparation_notes: prepNotes.trim(),
			});
			prepNotes = '';
			onPlanPrepared();
		} catch (e) {
			prepError = e instanceof Error ? e.message : 'Could not prepare plan.';
		} finally { prepBusy = false; }
	}

	$effect(() => { if (readOnly) prepNotes = prepDraft?.notes ?? ''; });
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

	const spData = $derived(plan ? (parseResolutionData(plan).spread_propaganda ?? {}) : {});

	// ── Pre-roll: summarise the message, say how it is spreading ─────────────
	// OnResolve parks the plan with no roll; the preparer's narration is posted for
	// the table (who read it to decide whether to help or interfere) and only then
	// does the roll open. Plans that rolled before the step existed carry no flag, so
	// "a roll exists for this plan" counts as done too.
	const rollForThisPlan = $derived(plan != null && activeRoll != null && activeRoll.plan_id === plan.id);
	const hasCommittedChoices = $derived(
		plan != null && choicesCommitted(parseResolutionData(plan)),
	);
	const preRollDone = $derived(
		(spData.pre_roll_done ?? false) || rollForThisPlan || hasCommittedChoices,
	);
	let preRollBusy = $state(false);
	async function submitPreRoll(p: Plan, values: Record<string, string>) {
		if (preRollBusy) return;
		preRollBusy = true; resError = '';
		try {
			const res = await castSpreadPropagandaRoll(p.id, (values.narration ?? '').trim());
			if (res.roll) ctx.onRollCreated(res.roll);
			onPlansChanged();
		} catch (e) {
			resError = e instanceof Error ? e.message : 'Could not open the roll.';
		} finally { preRollBusy = false; }
	}

	// A counter-propaganda plan (mar option d) opens at this same step, but its
	// preparer — the top interferer — may decline instead of rolling.
	const isCounter = $derived(spData.original_plan_id != null);
	async function declineCounter(p: Plan) {
		if (preRollBusy) return;
		preRollBusy = true; resError = '';
		try {
			await declineCounterPropaganda(p.id);
			onPlansChanged();
		} catch (e) {
			resError = e instanceof Error ? e.message : 'Could not decline.';
		} finally { preRollBusy = false; }
	}

	// Resolve state — make offers a single required option (create_artifact),
	// so it keeps the plain toggle picker. Mar is repeatable ("Choose options
	// equal to (difficulty − result) (repeatable)"), so it gets its own
	// counts/stepper picker below.
	let resError = $state('');
	let resBusy = $state(false);
	let choicesBusy = $state(false);

	// give_peer / break_self are genuinely repeatable — each pick owes a
	// separate sub-flow step (a peer handed over, an asset broken) — but only up
	// to what there is to spend it on. lay_low / counter_prop fire a single
	// immediate effect (an esteem lockout flag; a guarded one-shot recursive
	// plan), so a second pick would just spend budget for nothing.
	//
	// Every option is therefore capped at its live target count (marCap below),
	// and greyed with a reason when it has none — the same shape as Seek Answers'
	// picker. An uncapped picker let three give_peer picks commit against one
	// peer, after which /complete refused forever ("2 of 3 give-peer pick(s)
	// still to resolve") with nothing at the table able to satisfy them.
	let marCounts = $state<Record<string, number>>({
		give_peer: 0, lay_low: 0, break_self: 0, counter_prop: 0,
	});
	const marTotalPicked = $derived(Object.values(marCounts).reduce((a, b) => a + b, 0));
	const marRequiredPicks = $derived.by(() => {
		const result = activeRoll?.result;
		const difficulty = activeRoll?.adjusted_difficulty ?? activeRoll?.difficulty ?? null;
		if (result == null || difficulty == null) return null;
		return Math.max(0, difficulty - result);
	});

	// The preparer's retinue and breakables — what give_peer / break_self spend
	// picks on. Mirrors spEligibleGivePeers / spEligibleSelfBreaks on the server.
	// A blank asset counts as one break (it is destroyed outright); see
	// breakableAssets / adr/DRAFT_PEERS_AND_BLANK_ASSETS_PLAN.md D3.
	const preparerPeers = $derived(
		plan ? assets.filter(a => a.owner_id === plan.preparer_id && a.asset_type === 'peer' && !a.is_destroyed) : []
	);
	const preparerBreakable = $derived(plan ? breakableAssets(assets, plan.preparer_id) : []);
	const breakSelfCap = $derived(preparerBreakable.reduce((n, a) => n + breaksAvailable(a), 0));

	// counter_prop needs someone to have interfered with THIS roll: the top
	// interferer is who spreads propaganda of their own. The dice aren't on the
	// plan context, so fetch them once the mar picker is up. Fail OPEN on a fetch
	// error — the server re-checks and stays the authority; failing closed would
	// strand a legitimate pick behind a flaky request.
	//
	// Every player fetches them, not just the one choosing: a watcher's greyed copy of
	// the picker has to grey the same options for the same reasons, or its counter-
	// propaganda row would read "checking who interfered…" for good. The mar has
	// resolved by now, so every die is revealed and the route is open to the table
	// (it is the same roll the dice panel already shows everyone).
	let rollDice = $state<{ rollID: number; dice: DiceRollDie[] | null } | null>(null);
	$effect(() => {
		const rollID = activeRoll != null && activeRoll.plan_id === plan?.id ? activeRoll.id : null;
		if (rollID == null || rollOutcome !== 'mar' || choicesDone) return;
		let stale = false;
		getRoll(rollID)
			.then(d => { if (!stale) rollDice = { rollID, dice: d.dice }; })
			.catch(() => { if (!stale) rollDice = { rollID, dice: null }; });
		return () => { stale = true; };
	});
	/** Why counter_prop can't be picked right now, or null when it can. */
	const coOptBlocker = $derived.by((): string | null => {
		if (spData.original_plan_id != null) return 'not available on counter-propaganda';
		if (rollDice == null || rollDice.rollID !== activeRoll?.id) return 'checking who interfered…';
		if (rollDice.dice == null) return null;
		return rollDice.dice.some(d => d.is_interference) ? null : 'nobody interfered with this roll';
	});

	// Who the counter-propaganda option would go to, for the line under it. Empty
	// until the dice have loaded, when nobody interfered (the option is then greyed
	// with that reason), and on a counter-propaganda plan, where the option is shut.
	const topInterfererLine = $derived(
		counterPropLine({
			isCounter: spData.original_plan_id != null,
			dice: rollDice != null && rollDice.rollID === activeRoll?.id ? rollDice.dice : null,
			rankings,
			nameOf: playerSlot,
		}),
	);

	const marCap = $derived<Record<string, number>>({
		lay_low: 1,
		counter_prop: coOptBlocker == null ? 1 : 0,
		give_peer: preparerPeers.length,
		break_self: breakSelfCap,
	});
	const marCapacity = $derived(Object.values(marCap).reduce((a, b) => a + b, 0));
	// "Choose options equal to (difficulty − result)" — but if fewer picks have a
	// valid target than that, the preparer takes every one they can. Requiring the
	// full count would leave Apply disabled for good once the caps bind.
	const marPicksNeeded = $derived(
		marRequiredPicks == null ? null : Math.min(marRequiredPicks, marCapacity),
	);
	function marNote(key: string): string | null {
		const cap = marCap[key] ?? 0;
		if (cap === 0) {
			if (key === 'give_peer') return 'no peers to give';
			// "yours" is the preparer's own word; anyone else reads whose it is.
			if (key === 'break_self') return isPreparer ? 'nothing of yours left to break' : 'nothing of the preparer’s left to break';
			if (key === 'counter_prop') return coOptBlocker;
			return null;
		}
		if ((marCounts[key] ?? 0) >= cap) {
			return key === 'lay_low' || key === 'counter_prop' ? 'already chosen' : 'all targets picked';
		}
		return null;
	}
	function bumpMar(key: string, delta: number) {
		if (delta > 0 && (marCounts[key] ?? 0) >= (marCap[key] ?? 0)) return;
		if (delta > 0 && marPicksNeeded != null && marTotalPicked >= marPicksNeeded) return;
		const next = Math.max(0, (marCounts[key] ?? 0) + delta);
		marCounts = { ...marCounts, [key]: next };
	}
	function marFlatChoices(): string[] {
		const flat: string[] = [];
		for (const opt of MAR_OPTIONS.spread_propaganda ?? []) {
			for (let i = 0; i < (marCounts[opt.key] ?? 0); i++) flat.push(opt.key);
		}
		return flat;
	}

	// Only the mar is submitted by hand: a make's single option applies itself when
	// the dice land (ForcedChoicer), so there is nothing to pick.
	async function onApplyChoices(p: Plan, outcome: 'mar') {
		if (choicesBusy) return;
		choicesBusy = true; resError = '';
		try {
			await makeChoice(p.id, outcome, marFlatChoices());
			onPlansChanged();
		} catch (e) {
			resError = e instanceof Error ? e.message : 'Could not apply choices.';
		} finally { choicesBusy = false; }
	}

	async function onComplete(p: Plan) {
		if (resBusy) return;
		resBusy = true; resError = '';
		try {
			await completePlan(p.id);
			onPlansChanged();
		} catch (e) {
			resError = e instanceof Error ? e.message : 'Could not complete plan.';
		} finally { resBusy = false; }
	}

	const existingChoices = $derived((parseResolutionData(plan).make_mar_choices ?? []).map(c => c.option));
	const choicesDone = $derived(hasCommittedChoices);

	// ── Mar asset-picker effects (driven by the preparer) ─────────────────────
	// give_peer (a) and break_self (c) are repeatable: the preparer picks a
	// peer/marginalia to hand over or break once per pick. "Owed" comes from
	// how many times the option was picked (server-authoritative, mirrors
	// pickedChoiceCount on the backend) versus how many have been performed.
	const givePeerPicked = $derived(existingChoices.filter(c => c === 'give_peer').length);
	const givePeerDone = $derived(spData.give_peer_done ?? 0);
	const needsGivePeer = $derived(givePeerDone < givePeerPicked);
	const breakSelfPicked = $derived(existingChoices.filter(c => c === 'break_self').length);
	const breakSelfDone = $derived(spData.break_self_done ?? 0);
	const needsBreakSelf = $derived(breakSelfDone < breakSelfPicked);
	const marEffectsPending = $derived(needsGivePeer || needsBreakSelf);
	// A made plan requires the preparer to author the artifact before completion.
	const artifactPending = $derived(!!spData.artifact_required && spData.artifact_id == null);
	// Everything the preparer must still do before the plan can be completed.
	const preparerActionPending = $derived(marEffectsPending || artifactPending);
	// Steps still owed, in submits: the artifact, each peer to give, each asset to
	// break. The plan resolves itself when the last one lands (the server
	// auto-completes it), so the submit that takes this to one is the ending one.
	const stepsOwed = $derived(
		(artifactPending ? 1 : 0) + (givePeerPicked - givePeerDone) + (breakSelfPicked - breakSelfDone),
	);
	// A counter-propaganda answers a parent plan that may still owe a step (it carries
	// on) or may already have resolved (nothing left to carry on). Unknown says neither.
	const parentStatus = $derived.by(() => {
		const parentID = spData.original_plan_id;
		return parentID == null ? null : (plans.find(p => p.id === parentID)?.status ?? null);
	});
	const lastStepText = 'This is the last step: Spread Propaganda resolves when you submit.';
	// Who performs those steps: the preparer, or — after a Make Demands
	// perform_steps win — the winner, in their place (the server refuses the
	// preparer every one of them). The retinue and assets are still the
	// PREPARER's, so copy that says "your" has to say whose when they aren't
	// (the `whoHas` snippet). Who is choosing, for the lines a watcher reads about them:
	const actorID = $derived(plan ? resolutionActorID(plan, plans) : null);

	// give_peer: pick one of the preparer's peers and a recipient player.
	let givePeerID = $state<number | null>(null);
	let giveToPlayerID = $state<number | null>(null);
	let giveBusy = $state(false);
	async function submitGivePeer(p: Plan) {
		if (giveBusy || givePeerID == null || giveToPlayerID == null) return;
		giveBusy = true; resError = '';
		try {
			await spGivePeer(p.id, givePeerID, giveToPlayerID);
			givePeerID = null; giveToPlayerID = null;
			onPlansChanged();
		} catch (e) {
			resError = e instanceof Error ? e.message : 'Could not give up peer.';
		} finally { giveBusy = false; }
	}

	// break_self: break one of the preparer's own assets — tear a marginalia, or
	// (blank asset, picked with the sentinel id 0) destroy it outright.
	let breakMargID = $state<number | null>(null);
	let breakAssetID = $state<number | null>(null);
	let breakBusy = $state(false);
	const breakWarn = $derived(destructionWarning(assets.find(a => a.id === breakAssetID)));
	async function submitBreakSelf(p: Plan) {
		if (breakBusy || breakMargID == null || breakAssetID == null) return;
		breakBusy = true; resError = '';
		try {
			await spBreakSelf(p.id, breakAssetID, breakMargID);
			breakMargID = null; breakAssetID = null;
			onPlansChanged();
		} catch (e) {
			resError = e instanceof Error ? e.message : 'Could not break asset.';
		} finally { breakBusy = false; }
	}

	// Discharge a depletable step that has picks owed but no live target — no peer
	// left to give, nothing left to break. The server re-checks that no target
	// exists, so this only resolves a genuine dead end. Without it the row wedges:
	// completion is gated on every committed pick being performed or forfeited.
	let forfeitBusy = $state(false);
	async function forfeitStep(p: Plan, step: 'give_peer' | 'break_self') {
		if (forfeitBusy) return;
		forfeitBusy = true; resError = '';
		try {
			await forfeitSpreadPropagandaStep(p.id, step);
			onPlansChanged();
		} catch (e) {
			resError = e instanceof Error ? e.message : 'Could not skip step.';
		} finally { forfeitBusy = false; }
	}

	// ── Author the societal-shift artifact (preparer) ─────────────────────────
	// A made plan requires the preparer to author the artifact: create-artifact
	// creates it under the chosen name in one transaction (no placeholder). It is
	// required — it gates completion until the artifact exists.
	const needsArtifactCreation = $derived(amChoiceActor && artifactPending);
	// The make also asks the player to "describe the changes that come from this":
	// that narration rides in the same request as the artifact, so there is no
	// second gate for it (principle 3).
	let changesText = $state('');
	let artifactName = $state('');
	let artifactMarginalia = $state('');
	let nameBusy = $state(false);
	async function submitArtifactName(p: Plan) {
		if (nameBusy || !changesText.trim() || !artifactName.trim() || !artifactMarginalia.trim()) return;
		nameBusy = true; resError = '';
		try {
			await createArtifact(p.id, changesText.trim(), artifactName.trim(), [artifactMarginalia.trim()]);
			changesText = '';
			artifactName = '';
			artifactMarginalia = '';
			onPlansChanged();
		} catch (e) {
			resError = e instanceof Error ? e.message : 'Could not author the artifact.';
		} finally { nameBusy = false; }
	}
</script>

{#snippet whoHas()}{#if isPreparer || !plan}You have{:else}<PlayerName {players} id={plan.preparer_id} /> has{/if}{/snippet}
{#snippet noPeersToGive()}{@render whoHas()} no peers to give.{/snippet}
{#snippet nothingToBreak()}{@render whoHas()} nothing left to break.{/snippet}

{#if mode === 'prep'}
	<fieldset class="plan-form-fieldset" disabled={readOnly}>
		<div class="plan-form">
			{#if prepError}<ErrorText message={prepError} variant="panel" />{/if}
			<label class="form-label">
				Message and Methods
				<textarea rows={2} bind:value={prepNotes} class="form-textarea" maxlength={TEXT_LIMITS.NARRATIVE}
					placeholder="What are you spreading through the realm, and how? Distributing pamphlets? Giving sermons? Feeding talking points to town criers?" required></textarea>
			</label>
			{#if !readOnly}
				<div class="form-actions">
					<button class="action-btn primary" onclick={submitPrep} disabled={prepBusy || !prepNotes.trim()}>
						{prepBusy ? '…' : 'Prepare Spread Propaganda'}
					</button>
				</div>
			{/if}
		</div>
	</fieldset>

{:else if plan}
	<ResolvingCard {plan} {players} error={resError} showNotes={false}>
		<TargetPlanDemandOverlay {plan} {plans} {players} {assets} {currentPlayerID} />
		<!-- How hard the roll is, for everyone, until the dice land. -->
		{#if diceNotYetLanded(plan, ctx)}
			<PlanDifficulty {plan} {ctx} />
		{/if}
		{#if !choicesDone}
			<Buffet tabs={BUFFET_TABS} />
		{/if}
		<!-- The message. Before the pre-roll the prep note is only a draft (principle
		     2) and is labelled so; after it, the stated version replaces it. -->
		{#if preRollDone && spData.pre_roll_text}
			<QuotedText text={spData.pre_roll_text}>
				{#snippet label()}The message{/snippet}
			</QuotedText>
		{:else if plan.preparation_notes && (preRollDone || !isPreparer)}
			<QuotedText text={plan.preparation_notes}>
				{#snippet label()}{preRollDone ? 'The message, as prepared' : 'A draft of the message'}{/snippet}
			</QuotedText>
		{/if}

		{#if !preRollDone}
			<PreRollStep
				title={isCounter ? 'Answer with propaganda of your own' : 'Spread your message'}
				prompt={isCounter
					? "You interfered, and the plan marred. Summarize the message you want the public to take from your own propaganda and describe how you're spreading it, or decline."
					: "Summarize the message you want the public to take from your propaganda and describe again how you've been spreading it."}
				fields={[{
					key: 'narration',
					label: 'Your message',
					placeholder: 'What should the public take from this, and how have you been getting it out?',
					draft: plan.preparation_notes,
					rows: 4,
					max: TEXT_LIMITS.LONG_TEXT,
				}]}
				canAct={isPreparer}
				busy={preRollBusy}
				onSubmit={(v) => submitPreRoll(plan, v)}
			/>
			{#if isCounter && isPreparer}
				<!-- Declining is a move, not a dodge: a flop would land on you. -->
				<button class="action-btn secondary" onclick={() => declineCounter(plan)} disabled={preRollBusy}>
					Decline: spread nothing
				</button>
				<EndsNote text={parentStatus === 'resolving'
					? 'Declining ends this counter-propaganda with no effect. The Spread Propaganda it answers carries on.'
					: parentStatus === 'resolved'
						? 'Declining ends this counter-propaganda with no effect. The Spread Propaganda it answers has already ended.'
						: 'Declining ends this counter-propaganda with no effect.'} />
			{/if}

		<!-- While the dice are out the roll is the open step and carries its own
		     heading, so there is nothing to say until it lands. -->
		{:else if rollOutcome === 'mar' && !choicesDone}
			<!-- Option-picking. The choice actor picks; everyone else sees the same option
			     list greyed out and inert (ADR-006's mirror, as Spread Rumors draws it). The
			     counts a watcher sees are their own zeroed local state: mirroring the actor's
			     uncommitted ticks would need the resolve-draft channel, which is not built,
			     and a draft must never carry anything the table has not been told. -->
			<fieldset class="resolve-mirror-wrap choices-section"
				class:resolve-mirror={!amChoiceActor} disabled={!amChoiceActor}>
				<p class="choices-header">
					<span class="outcome-mar">Mar</span> options
				</p>
				<!-- The player choosing is told what to do; everyone else, what the actor is doing. -->
				<p class="choices-note">
					{#if amChoiceActor}Pick options{:else}<PlayerName {players} id={actorID} /> picks options{/if} equal to (difficulty − result) (repeatable){#if marPicksNeeded != null}: {amChoiceActor ? 'choose exactly' : 'exactly'} {marPicksNeeded}{/if}.
				</p>
				{#if marRequiredPicks != null && marPicksNeeded != null && marPicksNeeded < marRequiredPicks}
					<p class="choices-note muted">
						Only {marPicksNeeded} of the {marRequiredPicks} picks have a valid target, so {#if amChoiceActor}take every one you can{:else}<PlayerName {players} id={actorID} /> takes every one that can be{/if}.
					</p>
				{/if}
				{#each MAR_OPTIONS.spread_propaganda ?? [] as opt}
					{@const note = marNote(opt.key)}
					<!-- The label is second person ("your retinue") for the player choosing; a
					     watcher reads the same option in the neutral words the Buffet uses. -->
					{@const optLabel = amChoiceActor ? opt.label : (opt.summary ?? opt.label)}
					<Stepper label={optLabel} count={marCounts[opt.key] ?? 0} onstep={(d) => bumpMar(opt.key, d)} dimmed={(marCap[opt.key] ?? 0) === 0}
						incDisabled={(marCounts[opt.key] ?? 0) >= (marCap[opt.key] ?? 0) || (marPicksNeeded != null && marTotalPicked >= marPicksNeeded)}>
						{optLabel}{#if note}<span class="choices-note muted">{' '}— {note}</span>{/if}
					</Stepper>
					{#if opt.key === 'counter_prop' && topInterfererLine}
						<p class="choices-note muted"><SlotText text={topInterfererLine} {players} /></p>
					{/if}
				{/each}
				<p class="choices-note">
					Total picks: <strong>{marTotalPicked}</strong>{#if marPicksNeeded != null}{' '}/ {marPicksNeeded}{/if}
				</p>
				{#if amChoiceActor}
					<button class="action-btn primary"
						onclick={() => onApplyChoices(plan, 'mar')}
						disabled={choicesBusy || marTotalPicked === 0 || (marPicksNeeded != null && marTotalPicked !== marPicksNeeded)}>
						{choicesBusy ? '…' : 'Apply choices'}
					</button>
					<EndsNote
						show={marTotalPicked > 0 && (marCounts.give_peer ?? 0) === 0 && (marCounts.break_self ?? 0) === 0}
						text="No step is left after these picks, so Spread Propaganda resolves when you apply them." />
				{/if}
			</fieldset>

		{:else if choicesDone}
			<div class="complete-section">
				<ChoicesApplied choices={existingChoices} options={SP_ALL_OPTIONS} />

				{#if needsArtifactCreation}
					<div class="plan-form">
						<p class="choices-header">Your message sets society ablaze</p>
						<p class="choices-note">
							Describe the changes that come from this, and create an artifact that
							embodies the shift in society.
						</p>
						<label class="form-label">
							<span class="form-label-text">The changes society undergoes</span>
							<textarea rows={3} bind:value={changesText} class="form-textarea"
								maxlength={TEXT_LIMITS.LONG_TEXT} disabled={nameBusy}
								placeholder="How is the realm different now?"></textarea>
						</label>
						<AssetCreationForm
							{gameID}
							assetType="artifact"
							bind:name={artifactName}
							bind:marginalia={artifactMarginalia}
							disabled={nameBusy}
						/>
						<button class="action-btn primary" onclick={() => submitArtifactName(plan)}
							disabled={nameBusy || !changesText.trim() || !artifactName.trim() || !artifactMarginalia.trim()}>
							{nameBusy ? '…' : 'Create artifact'}
						</button>
						<EndsNote show={stepsOwed === 1} text={lastStepText} />
					</div>
				{/if}

				<!-- The picks still owed. The player acting on them works the live forms; every
				     other player sees the same pickers greyed out and inert, with no button
				     (the pickers take readOnly: their cards are not form controls, so the
				     disabled fieldset alone would not stop the keyboard). Both are built from
				     the preparer's public retinue. -->
				{#if marEffectsPending}
					<fieldset class="resolve-mirror-wrap" class:resolve-mirror={!amChoiceActor} disabled={!amChoiceActor}>
						{#if needsGivePeer}
							<div class="plan-form">
								<p class="choices-header">Give up a peer</p>
								<p class="ft-prompt">
									{#if amChoiceActor}
										A peer leaves {#if isPreparer || !plan}your{:else}<PlayerName {players} id={plan.preparer_id} />'s{/if} retinue. Hand it to another player.
									{:else}
										A peer leaves {#if isPreparer || !plan}your{:else}<PlayerName {players} id={plan.preparer_id} />'s{/if} retinue, to be handed to another player.
									{/if}
									{#if givePeerPicked > 1}{givePeerPicked - givePeerDone} of {givePeerPicked} remaining.{/if}
								</p>
								<CardPicker
									label="Peer to give up"
									items={preparerPeers}
									{players}
									emptyMessage={noPeersToGive}
									selected={givePeerID}
									onSelect={(id) => (givePeerID = id)}
									readOnly={!amChoiceActor}
								/>
								{#if preparerPeers.length === 0}
									<p class="choices-note muted">Nothing left to give — this pick has no valid target.</p>
									{#if amChoiceActor}
										<button class="action-btn primary"
											onclick={() => forfeitStep(plan, 'give_peer')} disabled={forfeitBusy}>
											{forfeitBusy ? '…' : 'Skip — no valid targets'}
										</button>
										<EndsNote show={stepsOwed === givePeerPicked - givePeerDone} text={lastStepText} />
									{/if}
								{:else}
									<PlayerChips
										players={playersExcept(players, plan.preparer_id)}
										isActive={(pl) => giveToPlayerID === pl.id}
										onSelect={(pl) => (giveToPlayerID = pl.id)}
										readOnly={!amChoiceActor}
									/>
									{#if amChoiceActor}
										<button class="action-btn primary" onclick={() => submitGivePeer(plan)}
											disabled={giveBusy || givePeerID == null || giveToPlayerID == null}>
											{giveBusy ? '…' : 'Give up peer'}
										</button>
										<EndsNote show={stepsOwed === 1} text={lastStepText} />
									{/if}
								{/if}
							</div>
						{/if}

						{#if needsBreakSelf}
							<div class="plan-form">
								<p class="choices-header">Break an asset</p>
								<p class="ft-prompt">
									{#if amChoiceActor}
										Break one of {#if isPreparer || !plan}your{:else}<PlayerName {players} id={plan.preparer_id} />'s{/if} own assets.
									{:else}
										<PlayerName {players} id={plan.preparer_id} /> breaks one of their own assets.
									{/if}
									{#if breakSelfPicked > 1}{breakSelfPicked - breakSelfDone} of {breakSelfPicked} remaining.{/if}
								</p>
								<CardPicker
									label="Marginalium to tear"
									items={preparerBreakable}
									{players}
									emptyMessage={nothingToBreak}
									marginaliaMode
									selectedMarginaliaID={breakMargID}
									selectedAssetID={breakAssetID}
									onSelectMarginalia={(mID, parent) => {
										breakMargID = mID;
										breakAssetID = parent?.id ?? null;
									}}
									readOnly={!amChoiceActor}
								/>
								{#if breakWarn}<Notice>{breakWarn}</Notice>{/if}
								{#if preparerBreakable.length === 0}
									<p class="choices-note muted">Nothing left to break — this pick has no valid target.</p>
									{#if amChoiceActor}
										<button class="action-btn primary"
											onclick={() => forfeitStep(plan, 'break_self')} disabled={forfeitBusy}>
											{forfeitBusy ? '…' : 'Skip — no valid targets'}
										</button>
										<EndsNote show={stepsOwed === breakSelfPicked - breakSelfDone} text={lastStepText} />
									{/if}
								{:else if amChoiceActor}
									<button class="action-btn primary" onclick={() => submitBreakSelf(plan)}
										disabled={breakBusy || breakMargID == null}>
										{breakBusy ? '…' : 'Break asset'}
									</button>
									<EndsNote show={stepsOwed === 1} text={lastStepText} />
								{/if}
							</div>
						{/if}
					</fieldset>
				{/if}

				{#if isPreparer && !preparerActionPending}
					<p class="complete-note">
						Write any follow-scene narration in the chat, then complete the plan.
					</p>
					<button class="action-btn primary" onclick={() => onComplete(plan)} disabled={resBusy}>
						{resBusy ? '…' : 'Complete plan'}
					</button>
				{/if}
			</div>
		{/if}
	</ResolvingCard>
{/if}
