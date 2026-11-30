<!-- MakeIntroductionsPanel.svelte
  Prep + resolve UI for the Make Introductions plan.
  Resolve flow: name the peers → dice roll → make/mar → arrivals → complete.

  The peers named pre-roll are DRAFTS, not assets: nobody joins a retinue until
  they arrive, and arriving is what creates them (adr/DRAFT_PEERS_AND_BLANK_ASSETS_PLAN.md
  D4). So this panel addresses peers by draft id throughout, reads their names
  out of resolution_data rather than the asset list, and owns two arrival forms:

    - the preparer's, for the make step's "add marginalia to each" and for a
      delayed peer finally turning up on their rescheduled row;
    - another player's, for the two mar outcomes whose marginalia isn't the
      preparer's to write.
-->
<script lang="ts">
	import AssetName from '$lib/components/shared/AssetName.svelte';
	import PlayerName from '$lib/components/shared/PlayerName.svelte';
	import { onDestroy, untrack } from 'svelte';
	import './planPanel.css';
	import {
		preparePlan,
		createIntroductionsPeer, finalizeIntroductionsPeers, introductionsArrival,
		introductionsMar, introductionsMarginalia, getAssetSuggestions,
		type Plan,
	} from '$lib/api';
	import ResolvingCard from './ResolvingCard.svelte';
	import SuggestionPicker from '../SuggestionPicker.svelte';
	import AssetCreationForm from '../AssetCreationForm.svelte';
	import PlayerChips from './PlayerChips.svelte';
	import Buffet, { type BuffetTab } from './shared/Buffet.svelte';
	import PlanDifficulty from './shared/PlanDifficulty.svelte';
	import { diceNotYetLanded } from '$lib/plans/difficulty';
	import TargetPlanDemandOverlay from './demand/TargetPlanDemandOverlay.svelte';
	import {
		choicesCommitted, parseResolutionData, playerName, playersExcept, resolutionActorID,
	} from './shared';
	import {
		parseMakeIntroductionsData, miDrafts, miHasArrived, miPendingArrivals,
	} from '$lib/plans/resolutionData/make_introductions';
	import type { PlanPanelProps } from './types';
	import { TEXT_LIMITS } from '$lib/textLimits';
	import FormField from './FormField.svelte';
	import EndsNote from './shared/EndsNote.svelte';
	import ErrorText from '$lib/components/shared/ErrorText.svelte';
	import Chip from '$lib/components/shared/Chip.svelte';

	const MI_MAR_OPTIONS = [
		{ key: 'other_retinue',  label: 'Another retinue' },
		{ key: 'broken_arrival', label: 'Not who you thought' },
		{ key: 'delayed',        label: 'Delayed' },
		{ key: 'broken_journey', label: 'Broken journey' },
	];

	// What each peer's mar can turn into — a read-only preview for every
	// player, so whoever might be named recipient or author can see it coming.
	const MI_BUFFET_TABS: BuffetTab[] = [
		{
			key: 'make', label: 'Make',
			always: 'Every named peer arrives, and the newcomer is described with a marginalia.',
		},
		{
			key: 'mar', label: 'Mar',
			intro: 'Each peer gets a different one of these:',
			opts: [
				{ key: 'other_retinue', label: 'Another retinue', desc: 'The peer joins another player’s retinue; that player writes their marginalia.' },
				{ key: 'broken_arrival', label: 'Not who you thought', desc: 'They arrive, but another player writes who they really are.' },
				{ key: 'delayed', label: 'Delayed', desc: 'A d6 sets how many rows they spend on the road; past row 13 they never arrive.' },
				{ key: 'broken_journey', label: 'Broken journey', desc: 'They arrive torn, marked by the journey.' },
			],
		},
	];

	let { ctx, plan = null, mode }: PlanPanelProps = $props();

	// Flat-name shim so the existing body keeps reading bare names. Each
	// $derived accessor stays reactive to ctx field changes.
	const gameID = $derived(ctx.gameID);
	const assets = $derived(ctx.assets);
	const players = $derived(ctx.players);
	const currentPlayerID = $derived(ctx.currentPlayerID);
	const plans = $derived(ctx.plans);
	const rollActive = $derived(ctx.rollActive);
	const rollOutcome = $derived(ctx.rollOutcome);
	const onPlansChanged = $derived(ctx.onPlansChanged);
	const onPlanPrepared = $derived(ctx.onPlanPrepared);

	const readOnly = $derived(ctx.readOnly);
	const prepDraft = $derived(ctx.prepDraft as { peer_count?: number; notes?: string } | null);

	// Every resolution step (naming, arrivals, mar fates) belongs to the
	// preparer — or, when a Make Demands perform_steps win transfers it, to the
	// winner alone; the server locks the preparer out then.
	//
	// Naming the peers and rolling are the exception: a perform_steps win is
	// post-roll only, so those stay with the preparer (the server 403s the winner).
	const actorID = $derived(plan ? resolutionActorID(plan, plans) : null);
	const isPreparer = $derived(plan != null && currentPlayerID === plan.preparer_id);
	const isActor = $derived(actorID != null && currentPlayerID === actorID);

	// Prep state
	let miPeerCount = $state(1);
	let prepNotes = $state('');
	let prepBusy = $state(false);
	let prepError = $state('');

	async function submitPrep() {
		if (prepBusy) return;
		if (!prepNotes.trim()) { prepError = 'Preparation notes are required.'; return; }
		prepBusy = true; prepError = '';
		try {
			await preparePlan(gameID, {
				plan_type: 'make_introductions',
				peer_count: miPeerCount,
				preparation_notes: prepNotes.trim(),
			});
			miPeerCount = 1;
			prepNotes = '';
			onPlanPrepared();
		} catch (e) {
			prepError = e instanceof Error ? e.message : 'Could not prepare plan.';
		} finally { prepBusy = false; }
	}

	$effect(() => {
		if (!readOnly) return;
		miPeerCount = prepDraft?.peer_count ?? 1;
		prepNotes = prepDraft?.notes ?? '';
	});
	let emitTimer: ReturnType<typeof setTimeout> | null = null;
	$effect(() => {
		if (readOnly || mode !== 'prep') return;
		void miPeerCount; void prepNotes;
		if (emitTimer) clearTimeout(emitTimer);
		emitTimer = setTimeout(() => {
			emitTimer = null;
			ctx.emitPrepDraft({ peer_count: miPeerCount, notes: prepNotes });
		}, 150);
	});
	onDestroy(() => { if (emitTimer) clearTimeout(emitTimer); });

	// Resolve state
	let resError = $state('');

	// Pre-roll peer-naming state.
	//
	// MI defers its dice roll until the preparer has named each of peer_count
	// peers. peerNames is sized to peer_count; entries that correspond to
	// already-recorded drafts are filled with the draft's name so the preparer
	// can resume after a refresh.
	const miData = $derived(plan ? parseMakeIntroductionsData(plan) : {});
	const miPeerCountTarget = $derived(miData.peer_count ?? 0);
	const drafts = $derived(miData.drafts ?? []);
	// A synthetic delayed-arrival plan carries one traveller and never names
	// anyone; it goes straight to that peer's arrival form.
	const isDelayedArrival = $derived(!!miData.delayed_arrival);
	const peersNamingDone = $derived(
		miPeerCountTarget > 0 && drafts.length >= miPeerCountTarget
	);
	// True only while we're in the pre-roll naming window: plan resolving,
	// no dice roll yet, preparer hasn't finalized.
	const needsPeerNaming = $derived(
		plan != null
			&& !isDelayedArrival
			&& !rollActive
			&& rollOutcome == null
			&& miPeerCountTarget > 0
			&& !peersNamingDone
	);

	let peerNames = $state<string[]>([]);
	let peersBusy = $state(false);
	let peersError = $state('');

	// Peer-name suggestions, one independent pool per slot: the slots are named
	// separately, so a reroll in one peer's picker must leave the others alone.
	// Fetched once the naming step appears for the preparer.
	let peerNameSuggestions = $state<string[][]>([]);
	let peerNameSuggLoading = $state(false);
	// Index of the slot currently rerolling, or null. One at a time is enough —
	// the button is only reachable in the slot the player is tapping.
	let peerNameRerolling = $state<number | null>(null);

	// null on failure, so callers can tell "no pool came back" from "the pool
	// is genuinely empty" and leave an existing one untouched.
	async function fetchPeerNamePool(): Promise<string[] | null> {
		try {
			return (await getAssetSuggestions(gameID, 'peer', 'name')).suggestions;
		} catch {
			return null;
		}
	}

	// Plain `let`, not $state — this guard is bookkeeping, and making it
	// reactive would feed the effect its own writes.
	let peerNamePoolsFetched = 0;
	$effect(() => {
		if (!needsPeerNaming || !isPreparer) return;
		const total = miPeerCountTarget;
		if (total <= 0 || peerNamePoolsFetched >= total) return;
		// Top up only the slots that lack a pool, so a later peer_count bump
		// can't wipe the pools (and highlighted picks) of existing slots.
		const have = peerNamePoolsFetched;
		peerNamePoolsFetched = total;
		if (have === 0) peerNameSuggLoading = true;
		Promise.all(Array.from({ length: total - have }, () => fetchPeerNamePool()))
			.then(pools => {
				peerNameSuggestions = [
					...peerNameSuggestions.slice(0, have),
					...pools.map(p => p ?? []),
				];
			})
			.finally(() => { peerNameSuggLoading = false; });
	});

	async function rerollPeerName(i: number) {
		peerNameRerolling = i;
		try {
			// Keep the slot's existing pool if the refetch fails — an empty
			// array would collapse its example row and lose the reroll button.
			const pool = await fetchPeerNamePool();
			if (pool) peerNameSuggestions[i] = pool;
		} finally {
			peerNameRerolling = null;
		}
	}

	// Resize peerNames whenever peer_count or the draft list changes.
	// Already-named slots are filled with the draft's name (so the user can see
	// them after a refresh); empty slots keep whatever's been typed so far.
	//
	// The carry-over read of peerNames is untracked: an effect that both reads
	// and writes the same state re-triggers itself, and Svelte aborts the flush
	// — which strands every other pending update in the component (it was the
	// suggestion pickers stuck on "Loading suggestions…").
	$effect(() => {
		if (!plan) return;
		const total = miPeerCountTarget;
		const named = drafts.map(d => d.name);
		untrack(() => {
			const next: string[] = [];
			for (let i = 0; i < total; i++) {
				next.push(named[i] ?? peerNames[i] ?? '');
			}
			peerNames = next;
		});
	});

	async function submitPeers() {
		if (peersBusy || !plan) return;
		const startIdx = drafts.length;
		for (let i = startIdx; i < miPeerCountTarget; i++) {
			const name = (peerNames[i] ?? '').trim();
			if (!name) {
				peersError = `Name peer ${i + 1} before continuing.`;
				return;
			}
		}
		peersBusy = true; peersError = '';
		try {
			for (let i = startIdx; i < miPeerCountTarget; i++) {
				await createIntroductionsPeer(plan.id, { name: peerNames[i].trim() });
			}
			await finalizeIntroductionsPeers(plan.id);
			onPlansChanged();
		} catch (e) {
			peersError = e instanceof Error ? e.message : 'Could not finalize peers.';
		} finally { peersBusy = false; }
	}

	// ── Arrival: the crossing from draft to asset ─────────────────────────────
	//
	// The preparer's form. Serves the make step ("add marginalia to each") and
	// the delayed peer who finally turns up on their rescheduled row. One peer
	// at a time, in naming order.
	const pendingArrivals = $derived(miPendingArrivals(miData));
	const arrivingDraft = $derived(pendingArrivals[0] ?? null);
	const arrivalsOwed = $derived(pendingArrivals.length);

	let arrivalName = $state('');
	let arrivalMarginalia = $state('');
	let arrivalBusy = $state(false);
	// Re-seed the form each time a different draft comes up for arrival: the
	// name arrives pre-filled from the pre-roll, the marginalia blank. The guard
	// is a plain let, not $state — an effect that reads its own writes
	// re-triggers itself and Svelte aborts the flush.
	let arrivalSeededFor: string | null = null;
	$effect(() => {
		const d = arrivingDraft;
		if (!d || arrivalSeededFor === d.id) return;
		arrivalSeededFor = d.id;
		arrivalName = d.name;
		arrivalMarginalia = '';
	});

	async function submitArrival() {
		if (arrivalBusy || !plan || !arrivingDraft) return;
		if (!arrivalName.trim() || !arrivalMarginalia.trim()) return;
		arrivalBusy = true; resError = '';
		try {
			await introductionsArrival(plan.id, {
				draft_id: arrivingDraft.id,
				name: arrivalName.trim(),
				marginalia: arrivalMarginalia.trim(),
			});
			arrivalSeededFor = null;
			arrivalName = ''; arrivalMarginalia = '';
			onPlansChanged();
		} catch (e) {
			resError = e instanceof Error ? e.message : 'Could not bring them to court.';
		} finally { arrivalBusy = false; }
	}

	// ── Per-peer mar resolution ───────────────────────────────────────────────
	const marPending = $derived(!!miData.mar_pending);
	const marOutcomes = $derived(miData.mar_outcomes ?? []);
	function outcomeFor(draftID: string) {
		return marOutcomes.find(o => o.draft_id === draftID) ?? null;
	}
	const unresolvedDrafts = $derived(drafts.filter(d => !outcomeFor(d.id)));
	// The peers that already have a fate, for the recap above the next one's form.
	const settledDrafts = $derived(drafts.filter(d => outcomeFor(d.id)));
	const allPeersDone = $derived(
		drafts.length > 0 && drafts.every(d => outcomeFor(d.id)?.done),
	);
	// Peers whose marginalia this player owes — both the broken_arrival author
	// and the other_retinue recipient, since D6 hands the note to the new owner.
	const myAuthorDrafts = $derived(
		drafts.filter(d => {
			const o = outcomeFor(d.id);
			return o != null && !o.done && o.author_player_id === currentPlayerID;
		}),
	);

	// Each peer gets a different outcome (rulebook p.52), so the ones already
	// handed out are greyed. The chip the preparer tapped is only honoured while
	// it is still free, which also moves the selection off a just-used default.
	const usedOutcomes = $derived(new Set<string>(marOutcomes.map(o => o.outcome)));
	let marPicked = $state('other_retinue');
	const marOutcome = $derived(
		usedOutcomes.has(marPicked)
			? (MI_MAR_OPTIONS.find(o => !usedOutcomes.has(o.key))?.key ?? marPicked)
			: marPicked,
	);

	// Outcomes still waiting on someone's marginalia. The plan resolves the moment
	// every peer has an outcome and none of these remain, so the submit that takes
	// both to zero is the ending one (and the line under it says so).
	const outcomesAwaitingWriting = $derived(marOutcomes.filter(o => !o.done).length);
	const resolveEndsPlan = $derived(
		unresolvedDrafts.length === 1 && outcomesAwaitingWriting === 0
			&& marOutcome !== 'other_retinue' && marOutcome !== 'broken_arrival',
	);
	const authorEndsPlan = $derived(unresolvedDrafts.length === 0 && outcomesAwaitingWriting === 1);
	// Why the last tapped, already-used chip is unavailable (aria-disabled chips
	// stay tappable so the reason shows on touch — style guide).
	let usedNotice = $state('');
	function pickOutcome(key: string) {
		if (usedOutcomes.has(key)) {
			const label = MI_MAR_OPTIONS.find(o => o.key === key)?.label ?? key;
			usedNotice = `${label} is already taken by another peer — each new peer gets a different outcome.`;
			return;
		}
		usedNotice = '';
		marPicked = key;
	}
	let marTargetPlayer = $state<number | null>(null);
	let marText = $state('');
	let marJourneyText = $state('');
	let marBusy = $state(false);
	const marReady = $derived(
		((marOutcome === 'other_retinue' || marOutcome === 'broken_arrival') && marTargetPlayer != null)
		|| marOutcome === 'delayed'
		|| (marOutcome === 'broken_journey' && !!marText.trim() && !!marJourneyText.trim()),
	);
	async function submitMar(draftID: string) {
		if (marBusy || !plan) return;
		marBusy = true; resError = '';
		try {
			const params: {
				draft_id: string; outcome: string;
				target_player_id?: number; text?: string; journey_text?: string;
			} = { draft_id: draftID, outcome: marOutcome };
			if (marOutcome === 'other_retinue' || marOutcome === 'broken_arrival') {
				params.target_player_id = marTargetPlayer ?? undefined;
			}
			if (marOutcome === 'broken_journey') {
				params.text = marText.trim();
				params.journey_text = marJourneyText.trim();
			}
			await introductionsMar(plan.id, params);
			marPicked = 'other_retinue'; usedNotice = ''; marTargetPlayer = null;
			marText = ''; marJourneyText = '';
			onPlansChanged();
		} catch (e) {
			resError = e instanceof Error ? e.message : 'Could not resolve peer.';
		} finally { marBusy = false; }
	}

	let authorText = $state('');
	let authorBusy = $state(false);
	async function submitAuthor(draftID: string) {
		if (authorBusy || !plan || !authorText.trim()) return;
		authorBusy = true; resError = '';
		try {
			await introductionsMarginalia(plan.id, draftID, authorText.trim());
			authorText = '';
			onPlansChanged();
		} catch (e) {
			resError = e instanceof Error ? e.message : 'Could not write marginalia.';
		} finally { authorBusy = false; }
	}

	/** How a resolved peer's fate reads back in the recap list. */
	function marOutcomeLabel(o: { outcome: string; done: boolean }): string {
		const label = MI_MAR_OPTIONS.find(x => x.key === o.outcome)?.label ?? o.outcome;
		return o.done ? label : `${label} (awaiting marginalia)`;
	}
</script>

{#if mode === 'prep'}
	<fieldset class="plan-form-fieldset" disabled={readOnly}>
		<div class="plan-form">
			{#if prepError}<ErrorText message={prepError} variant="panel" />{/if}
			<FormField label="Number of peers">
				<div class="chip-row count-chips">
					{#each [1, 2, 3, 4] as n}
						<Chip selected={miPeerCount === n} theirs={readOnly} onclick={() => (miPeerCount = n)}>{n}</Chip>
					{/each}
				</div>
			</FormField>
			<p class="form-hint">Difficulty will be {2 + miPeerCount}.</p>
			<label class="form-label">
				Intent
				<textarea rows={2} bind:value={prepNotes} class="form-textarea" maxlength={TEXT_LIMITS.NARRATIVE}
					placeholder="What role will they fill, in court or otherwise?" required></textarea>
			</label>
			{#if !readOnly}
				<div class="form-actions">
					<button class="action-btn primary" onclick={submitPrep} disabled={prepBusy || !prepNotes.trim()}>
						{prepBusy ? '…' : 'Prepare Make Introductions'}
					</button>
				</div>
			{/if}
		</div>
	</fieldset>

{:else if plan}
	<!-- The server commits the roll's outcome the moment the dice land (ForcedChoice), so
	     "committed" is the marker, not the picks: the mar commits with none. -->
	{@const choicesDone = choicesCommitted(parseResolutionData(plan))}

	<ResolvingCard {plan} {players} error={resError}>
		<TargetPlanDemandOverlay {plan} {plans} {players} {assets} {currentPlayerID} />
		{#if !isDelayedArrival && diceNotYetLanded(plan, ctx) && !choicesDone}
			<!-- Before the dice land: how hard the roll is, and what it can bring. -->
			{#if miPeerCountTarget > 0}
				<PlanDifficulty {plan} {ctx} />
			{/if}
			<Buffet tabs={MI_BUFFET_TABS} />
		{/if}
		{#if isDelayedArrival}
			{#if arrivingDraft && isActor}
				<div class="plan-form">
					<p class="ft-prompt">
						<AssetName name={arrivingDraft.name} /> has finally reached court. Describe them
						as they arrive.
					</p>
					<AssetCreationForm
						{gameID}
						assetType="peer"
						bind:name={arrivalName}
						bind:marginalia={arrivalMarginalia}
						disabled={arrivalBusy}
						nameLabel="1 · Name"
						marginaliaLabel="2 · First marginalia"
					/>
					<div class="form-actions">
						<button class="action-btn primary" onclick={submitArrival}
							disabled={arrivalBusy || !arrivalName.trim() || !arrivalMarginalia.trim()}>
							{arrivalBusy ? '…' : 'They arrive'}
						</button>
					</div>
				</div>
			{/if}

		{:else if needsPeerNaming && isPreparer}
			<div class="mi-naming">
				<p class="ft-prompt">
					Name each of the {miPeerCountTarget}
					{miPeerCountTarget === 1 ? 'peer' : 'peers'} you're introducing.
					Once you finalize, the dice will roll — you'll describe whoever
					actually turns up.
				</p>
				{#if peersError}<ErrorText message={peersError} variant="panel" />{/if}
				{#each peerNames as _, i (i)}
					{@const locked = drafts[i] != null}
					<div class="form-label">
						<span>Peer {i + 1}:</span>
						{#if locked}
							<input
								type="text"
								class="form-input"
								bind:value={peerNames[i]}
								disabled
							/>
						{:else}
							<SuggestionPicker
								suggestions={peerNameSuggestions[i] ?? []}
								bind:value={peerNames[i]}
								loading={peerNameSuggLoading}
								placeholder="Name, title, role…"
								maxlength={TEXT_LIMITS.NAME}
								onReroll={() => rerollPeerName(i)}
								rerolling={peerNameRerolling === i}
								disabled={peersBusy}
							/>
						{/if}
					</div>
				{/each}
				<div class="form-actions">
					<button class="action-btn primary" onclick={submitPeers} disabled={peersBusy}>
						{peersBusy ? '…' : (drafts.length > 0 ? 'Resume & roll' : 'Name peers & roll')}
					</button>
				</div>
			</div>

		<!-- While the dice are out the roll is the open step and carries its own
		     heading, so there is nothing to say until it lands. -->
		{:else if rollOutcome === 'make'}
			<!-- The make has one option, so the server applies it when the dice land and
			     the arrival forms start immediately; the last arrival ends the plan. -->
			{#if choicesDone && arrivingDraft && isActor}
				<div class="plan-form">
					<p class="ft-prompt">
						<AssetName name={arrivingDraft.name} /> arrives at court. Describe them —
						every newcomer needs a marginalia.
						{#if arrivalsOwed > 1}<span class="muted">({arrivalsOwed} left)</span>{/if}
						{#if arrivalsOwed === 1}<span class="muted">The last arrival ends the plan.</span>{/if}
					</p>
					<AssetCreationForm
						{gameID}
						assetType="peer"
						bind:name={arrivalName}
						bind:marginalia={arrivalMarginalia}
						disabled={arrivalBusy}
						nameLabel="1 · Name"
						marginaliaLabel="2 · First marginalia"
					/>
					<div class="form-actions">
						<button class="action-btn primary" onclick={submitArrival}
							disabled={arrivalBusy || !arrivalName.trim() || !arrivalMarginalia.trim()}>
							{arrivalBusy ? '…' : (arrivalsOwed === 1 ? 'They arrive — the plan resolves' : 'They arrive')}
						</button>
					</div>
				</div>
			{/if}

		{:else if rollOutcome === 'mar'}
			{#if marPending}
				<div class="mi-mar">
					{#if settledDrafts.length > 0}
						<div class="recap">
							{#each settledDrafts as d (d.id)}
								<p class="choices-applied">{d.name} — {marOutcomeLabel(outcomeFor(d.id)!)}</p>
							{/each}
						</div>
					{/if}

					{#each myAuthorDrafts as d (d.id)}
						{@const o = outcomeFor(d.id)}
						<div class="plan-form">
							<p class="ft-prompt">
								{#if o?.outcome === 'other_retinue'}
									<AssetName name={d.name} /> is joining your retinue. Write the marginalia
									that defines them.
								{:else}
									<AssetName name={d.name} /> arrives, but isn't who <PlayerName {players} id={plan.preparer_id} />
									thought they were. Write the marginalia that says who they really are.
								{/if}
							</p>
							<textarea rows={2} class="form-textarea" bind:value={authorText} maxlength={TEXT_LIMITS.MARGINALIA}
								placeholder="Who has arrived at court?"></textarea>
							<button class="action-btn primary" onclick={() => submitAuthor(d.id)}
								disabled={authorBusy || !authorText.trim()}>
								{authorBusy ? '…' : 'Write marginalia'}
							</button>
							<EndsNote show={authorEndsPlan}
								text="You are the last one the plan is waiting on: Make Introductions resolves when you submit." />
						</div>
					{/each}

					{#if isActor && unresolvedDrafts.length > 0}
						{@const d = unresolvedDrafts[0]}
						<div class="plan-form">
							<p class="ft-prompt">
								Resolve <AssetName name={d.name} />
								({unresolvedDrafts.length} remaining):
							</p>
							<div class="chip-row">
								{#each MI_MAR_OPTIONS as opt (opt.key)}
									{@const used = usedOutcomes.has(opt.key)}
									<Chip selected={marOutcome === opt.key}
										aria-disabled={used ? true : undefined}
										onclick={() => pickOutcome(opt.key)}
									><span class:struck={used}>{opt.label}</span></Chip>
								{/each}
							</div>
							{#if usedNotice}
								<p class="form-hint" role="status">{usedNotice}</p>
							{/if}
							{#if marOutcome === 'other_retinue' || marOutcome === 'broken_arrival'}
								<FormField label={marOutcome === 'other_retinue' ? 'Joins which retinue' : 'Who writes their marginalia'}>
									<PlayerChips
										players={playersExcept(players, plan.preparer_id)}
										isActive={(p) => marTargetPlayer === p.id}
										onSelect={(p) => (marTargetPlayer = p.id)}
									/>
								</FormField>
								<p class="form-hint">
									{marOutcome === 'other_retinue'
										? 'They write the marginalia, and the newcomer joins them once they have.'
										: `They write the marginalia, so the newcomer arrives but isn't who ${playerName(players, plan.preparer_id)} thought they were.`}
								</p>
							{:else if marOutcome === 'delayed'}
								<p class="form-hint">
									A d6 decides how many rows they spend on the road. Past row 13
									and they never arrive at all.
								</p>
							{:else if marOutcome === 'broken_journey'}
								<label class="form-label">
									Who arrived
									<textarea rows={2} class="form-textarea" bind:value={marText} maxlength={TEXT_LIMITS.MARGINALIA}
										placeholder="A description, a function, a fun fact…"></textarea>
								</label>
								<label class="form-label">
									What the journey cost them (arrives torn)
									<textarea rows={2} class="form-textarea" bind:value={marJourneyText} maxlength={TEXT_LIMITS.MARGINALIA}
										placeholder="The mark of an arduous journey…"></textarea>
								</label>
							{/if}
							<button class="action-btn primary" onclick={() => submitMar(d.id)}
								disabled={marBusy || !marReady}>
								{marBusy ? '…' : 'Resolve peer'}
							</button>
							<EndsNote show={resolveEndsPlan}
								text="This is the last newcomer: Make Introductions resolves when you submit." />
						</div>
					{/if}

					<!-- Everyone not settling the newcomers sees the four fates, greyed out and inert,
					     with the ones already handed out struck through. Nothing is shown picked:
					     the actor's choice is local until it is submitted, and what they would then
					     write (who joins, who describes, the journey) is text, not a pick. -->
					{#if !isActor && unresolvedDrafts.length > 0}
						{@const d = unresolvedDrafts[0]}
						<fieldset class="resolve-mirror-wrap resolve-mirror" disabled>
							<div class="plan-form">
								<p class="ft-prompt">
									Resolving <AssetName name={d.name} />
									({unresolvedDrafts.length} remaining):
								</p>
								<div class="chip-row">
									{#each MI_MAR_OPTIONS as opt (opt.key)}
										{@const used = usedOutcomes.has(opt.key)}
										<Chip aria-disabled={used ? true : undefined}
										><span class:struck={used}>{opt.label}</span></Chip>
									{/each}
								</div>
							</div>
						</fieldset>
					{/if}

					{#if isActor && unresolvedDrafts.length === 0 && !allPeersDone}
						<p class="ft-prompt muted">
							Every newcomer is settled. The plan resolves as soon as the others have
							written the marginalia they owe.
						</p>
					{/if}
				</div>
			{/if}
		{/if}
	</ResolvingCard>
{/if}

<style>
	/* The naming form and the mar's fates are each one step: a column of groups
	   with the step's gap between them. */
	.mi-naming,
	.mi-mar {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}

	/* One list, one block: the settled peers' lines sit close together, a full step
	   gap above the form for the next peer. */
	.recap {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
	}

	/* An outcome already handed out is struck through as well as faint, so it
	   reads as taken without colour. (The chip's own aria-disabled look makes it
	   faint.) */
	.struck { text-decoration: line-through; }

	/* A single digit is a short word, so the count chips are held to the tap
	   width. The chip is a child component's element, hence :global. */
	.count-chips :global(.chip) { min-width: var(--size-tap); }
</style>
