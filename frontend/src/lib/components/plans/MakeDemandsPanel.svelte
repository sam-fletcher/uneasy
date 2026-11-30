<!-- MakeDemandsPanel.svelte
  Prep + resolve UI for the Make Demands plan (Tier 3, Power, variable delay).

  Flow:
  - Prep: pick a target plan from the public record. The demand lands on
    the target's row, slotted in immediately before it (so it resolves
    first within the row); the picker shows that to the preparer.
  - Resolve: dice roll → make→draft picker (alternating between demander and
    target-plan preparer, higher power-rank picks first); mar→counter-demand
    picker visible to the target.

  Stage 4 effects (the four draft options) are *not* rendered here; they are
  rendered on the *target* plan via TargetPlanDemandOverlay. This panel only
  handles the demand plan's own resolution UI.
-->
<script lang="ts">
	import PlayerName from '$lib/components/shared/PlayerName.svelte';
	import SlotText from '$lib/components/shared/SlotText.svelte';
	import { onDestroy } from 'svelte';
	import './planPanel.css';
	import {
		preparePlan, completePlan,
		draftChoice, counterDemand,
		type Plan, type Asset, type Player, type Ranking, type DiceRoll,
	} from '$lib/api';
	import ResolvingCard from './ResolvingCard.svelte';
	import {
		PLAN_SHORT, parseResolutionData, demandedPlanIDs,
		DEMAND_OPTIONS, DEMAND_OPTION_LABELS, draftOptionViews, pickAfterTap, type DemandOption,
	} from './shared';

	import type { PlanPanelProps } from './types';
	import { TEXT_LIMITS } from '$lib/textLimits';
	import ErrorText from '$lib/components/shared/ErrorText.svelte';
	import PlayerShape from '$lib/components/shared/PlayerShape.svelte';
	import OptionCard from '$lib/components/shared/OptionCard.svelte';
	import FormField from './FormField.svelte';
	import EndsNote from './shared/EndsNote.svelte';
	import FinishedStep from './shared/FinishedStep.svelte';
	import PlanDifficulty from './shared/PlanDifficulty.svelte';
	import { diceNotYetLanded } from '$lib/plans/difficulty';
	import Buffet from './shared/Buffet.svelte';
	import { DEMANDER_SLOT, TARGET_SLOT, demandBuffet, demandOptionLine } from '$lib/plans/buffets';

	let { ctx, plan = null, mode }: PlanPanelProps = $props();

	const gameID = $derived(ctx.gameID);
	const players = $derived(ctx.players);
	const rankings = $derived(ctx.rankings);
	const currentPlayerID = $derived(ctx.currentPlayerID);
	const focusPlayerID = $derived(ctx.focusPlayerID);
	const currentRow = $derived(ctx.currentRow);
	const plans = $derived(ctx.plans);
	const rollOutcome = $derived(ctx.rollOutcome);
	const onPlansChanged = $derived(ctx.onPlansChanged);
	const onPlanPrepared = $derived(ctx.onPlanPrepared);

	const readOnly = $derived(ctx.readOnly);
	const prepDraft = $derived(ctx.prepDraft as {
		target_plan_id?: number | null;
		notes?: string;
	} | null);

	// ── Prep ─────────────────────────────────────────────────────────────────

	// The player whose prep form this is. The preparer's own form is the viewer's;
	// a watcher's read-only mirror is the focus player's, so the list is the one
	// the preparer picks from, not the watcher's. The Duel and War prep forms
	// build their mirrors the same way.
	const draftPreparerID = $derived(readOnly ? focusPlayerID : currentPlayerID);

	// A plan is targetable iff it is not the preparer's own, not Make War, not
	// another demand, still pending, has a row, and has not already spent its one
	// demand slot (demandedPlanIDs — a resolved demand still holds it). Must
	// stay in lockstep with the server-side filter in
	// mdHandler.CheckPrepEligibility / ValidatePreparation
	// (handler/plan_make_demands.go) — the eligibility endpoint uses that
	// filter to grey out the Make Demands card when this list would be empty.
	const targetablePlans = $derived.by(() => {
		const targetedSet = demandedPlanIDs(plans);
		return plans.filter(p =>
			p.plan_type !== 'make_demands' &&  // demand-on-demand: rejected server-side (Stage-4 routes can't service it)
			p.plan_type !== 'make_war' &&
			p.preparer_id !== draftPreparerID &&
			// A demand slots in *before* its target within the same row, so a
			// target whose resolution has already started can't be demanded
			// against — there's no "before" left.
			p.status === 'pending' &&
			// Variable-delay plans awaiting their delay reveal have no row
			// yet; demand placement is derived from the target's row, so
			// they're not targetable until the reveal closes.
			p.row_number != null &&
			!targetedSet.has(p.id),
		);
	});

	let targetPlanID = $state<number | null>(null);
	let prepNotes = $state('');
	let prepBusy = $state(false);
	let prepError = $state('');

	const selectedTarget = $derived(
		targetPlanID == null ? null : (targetablePlans.find(p => p.id === targetPlanID) ?? null),
	);

	const landingRow = $derived(selectedTarget?.row_number ?? null);

	async function submitPrep() {
		if (prepBusy) return;
		if (targetPlanID == null) { prepError = 'Pick a target plan.'; return; }
		const notes = prepNotes.trim();
		if (notes === '') { prepError = 'Frame the demand in fiction — preparation notes are required.'; return; }
		prepBusy = true; prepError = '';
		try {
			await preparePlan(gameID, {
				plan_type: 'make_demands',
				target_plan_id: targetPlanID,
				preparation_notes: notes,
			});
			targetPlanID = null;
			prepNotes = '';
			onPlanPrepared();
		} catch (e) {
			prepError = e instanceof Error ? e.message : 'Could not prepare demand.';
		} finally { prepBusy = false; }
	}

	$effect(() => {
		if (!readOnly) return;
		targetPlanID = prepDraft?.target_plan_id ?? null;
		prepNotes = prepDraft?.notes ?? '';
	});
	let emitTimer: ReturnType<typeof setTimeout> | null = null;
	$effect(() => {
		if (readOnly || mode !== 'prep') return;
		void targetPlanID; void prepNotes;
		if (emitTimer) clearTimeout(emitTimer);
		emitTimer = setTimeout(() => {
			emitTimer = null;
			ctx.emitPrepDraft({ target_plan_id: targetPlanID, notes: prepNotes });
		}, 150);
	});
	onDestroy(() => { if (emitTimer) clearTimeout(emitTimer); });

	// ── Resolve: derived state ────────────────────────────────────────────────

	const rd = $derived(parseResolutionData(plan).make_demands ?? {});
	const draftChoices = $derived(rd.draft_choices ?? []);
	const counterPlaced = $derived(rd.counter_demand_placed ?? false);
	const draftComplete = $derived(draftChoices.length === 4);

	const targetPlan = $derived(
		plan?.targeted_plan_id == null ? null
			: (plans.find(p => p.id === plan!.targeted_plan_id) ?? null),
	);

	function powerRank(playerID: number | null | undefined): number | null {
		if (playerID == null) return null;
		return rankings.find(r => r.category === 'power' && r.player_id === playerID)?.rank ?? null;
	}

	// Higher power rank (lower rank number) picks first.
	const draftOrder = $derived.by<number[]>(() => {
		if (!plan || !targetPlan) return [];
		const dID = plan.preparer_id;
		const tID = targetPlan.preparer_id;
		const dRank = powerRank(dID);
		const tRank = powerRank(tID);
		if (dRank == null || tRank == null) return [dID, tID];
		return dRank < tRank ? [dID, tID] : [tID, dID];
	});

	const nextPickerID = $derived(
		draftComplete ? null : (draftOrder[draftChoices.length % 2] ?? null),
	);

	const remainingOptions = $derived.by<DemandOption[]>(() => {
		const taken = new Set(draftChoices.map(c => c.option));
		return DEMAND_OPTIONS.filter(o => !taken.has(o));
	});

	// Options that would do nothing against this target are shown, greyed, with
	// the reason — see draftOptionViews for when they stay pickable.
	const optionViews = $derived(
		targetPlan ? draftOptionViews(remainingOptions, targetPlan.plan_type)
			: remainingOptions.map(option => ({ option, reason: null, disabled: false })),
	);
	const allRemainingInert = $derived(
		optionViews.length > 0 && optionViews.every(v => v.reason != null),
	);

	const winners = $derived.by<Partial<Record<DemandOption, number>>>(() => {
		const w: Partial<Record<DemandOption, number>> = {};
		for (const c of draftChoices) {
			if ((DEMAND_OPTIONS as string[]).includes(c.option)) {
				w[c.option as DemandOption] = c.player_id;
			}
		}
		return w;
	});

	// ── Resolve: draft picker ─────────────────────────────────────────────────

	// The labels read "Title — what it does". A card gives the title a line of its
	// own and the effect the smaller line under it; a finished pick is the title.
	function optionParts(opt: DemandOption): { title: string; effect: string } {
		const [title, ...rest] = DEMAND_OPTION_LABELS[opt].split(' — ');
		const effect = rest.join(' — ');
		return { title, effect: effect.charAt(0).toUpperCase() + effect.slice(1) };
	}

	// What an option does against THIS target, or that it does nothing and why: the same line as the
	// "What can happen" before the dice. The generic effect is only the fallback for a target plan that
	// is not on this client. The picker and a watcher's mirror both say it with this. The target's
	// name is a `{target}` slot, which <SlotText> draws as a <PlayerName> (`slotIDs` fills it).
	function optionLine(opt: DemandOption): string {
		return targetPlan
			? demandOptionLine(opt, targetPlan.plan_type, TARGET_SLOT)
			: optionParts(opt).effect;
	}
	const slotIDs = $derived({
		demander: plan?.preparer_id ?? null,
		target: targetPlan?.preparer_id ?? null,
	});

	let pickedOption = $state<DemandOption | null>(null);
	let draftBusy = $state(false);
	let resError = $state('');

	const amNextPicker = $derived(currentPlayerID != null && currentPlayerID === nextPickerID);

	async function submitDraftPick() {
		if (!plan || pickedOption == null || draftBusy) return;
		draftBusy = true; resError = '';
		try {
			await draftChoice(plan.id, pickedOption);
			pickedOption = null;
			onPlansChanged();
		} catch (e) {
			resError = e instanceof Error ? e.message : 'Could not record draft pick.';
		} finally { draftBusy = false; }
	}

	// ── Resolve: counter-demand picker (mar) ──────────────────────────────────

	// Counter-demand may target only the original demander's plans (per spec)
	// — and only their currently unresolved, non-Make-War, non-self plans (the
	// usual demand-target rules, applied with the *target preparer* as the
	// nominal player). The "Defer" option attaches the counter to the next
	// plan the original demander prepares.
	const counterTargetablePlans = $derived.by(() => {
		if (!plan || !targetPlan) return [];
		const targetedSet = demandedPlanIDs(plans);
		return plans.filter(p =>
			p.preparer_id === plan!.preparer_id &&  // original demander's plans only
			p.plan_type !== 'make_war' &&
			p.plan_type !== 'make_demands' &&
			p.status !== 'resolved' && p.status !== 'cancelled' &&
			!targetedSet.has(p.id),
		);
	});

	const amCounterTarget = $derived(
		plan != null && targetPlan != null && currentPlayerID === targetPlan.preparer_id,
	);

	type CounterChoice = 'defer' | number;
	let counterChoice = $state<CounterChoice | null>(null);
	let counterBusy = $state(false);

	async function submitCounter() {
		if (!plan || counterChoice == null || counterBusy) return;
		counterBusy = true; resError = '';
		try {
			await counterDemand(plan.id, counterChoice === 'defer' ? null : counterChoice);
			counterChoice = null;
			onPlansChanged();
		} catch (e) {
			resError = e instanceof Error ? e.message : 'Could not place counter-demand.';
		} finally { counterBusy = false; }
	}

	// ── Complete ──────────────────────────────────────────────────────────────

	// Gated on the ROLL outcome, not plan.result: plan.result stays null for the
	// whole of a plan's 'resolving' life (the server writes it in the same
	// statement that marks the plan resolved), so gating on it meant this button
	// never rendered and the demand could never be completed. The backend's
	// CanComplete had the same bug and now reads the outcome recorded in
	// resolution_data — see adr/MAKE_DEMANDS_AUDIT.md, D1.
	const canComplete = $derived.by(() => {
		if (!plan) return false;
		if (rollOutcome === 'make') return draftComplete;
		if (rollOutcome === 'mar') return counterPlaced;
		return false;
	});

	let resBusy = $state(false);
	async function onComplete() {
		if (!plan || resBusy) return;
		resBusy = true; resError = '';
		try {
			await completePlan(plan.id);
			onPlansChanged();
		} catch (e) {
			resError = e instanceof Error ? e.message : 'Could not complete plan.';
		} finally { resBusy = false; }
	}
</script>

{#if mode === 'prep'}
	<fieldset class="plan-form-fieldset" disabled={readOnly}>
		<div class="plan-form">
			{#if prepError}<ErrorText message={prepError} variant="panel" />{/if}

			{#if targetablePlans.length === 0}
				<!-- Backstop only: the eligibility endpoint (mdNoTargetReason,
				     handler/plan_make_demands.go) normally greys out the card
				     before this panel can open. Reachable if the board changed
				     after eligibility was fetched. -->
				<p class="muted">No plan on the public record can be demanded against
					right now (own plans, other demands, Make War, resolving/resolved,
					and already-demanded plans are excluded).</p>
			{:else}
				<!-- A plan to aim at is an option card (the house piece, as the counter-demand
				     picker below), not a native select: the browser draws its own list, in
				     its own colours, and a phone opens it as a system sheet. -->
				<FormField label="Target plan">
					<div class="option-list">
						{#each targetablePlans as p (p.id)}
							{@const picked = targetPlanID === p.id}
							{#snippet planTitle()}{PLAN_SHORT[p.plan_type] ?? p.plan_type} by <PlayerName {players} id={p.preparer_id} />{/snippet}
							<OptionCard
								title={planTitle}
								description="Row {p.row_number}"
								selected={picked}
								theirs={readOnly}
								onclick={() => (targetPlanID = picked ? null : p.id)}
							/>
						{/each}
					</div>
				</FormField>

				<label class="form-label">
					Motivation
					<textarea rows={3} bind:value={prepNotes} class="form-textarea" maxlength={TEXT_LIMITS.NARRATIVE}
						placeholder="Why are you getting involved?" required></textarea>
				</label>

				{#if !readOnly}
					<div class="form-actions">
						<button class="action-btn primary" onclick={submitPrep}
							disabled={prepBusy || targetPlanID == null || !prepNotes.trim()}>
							{prepBusy ? '…' : 'Prepare Make Demands'}
						</button>
					</div>
				{/if}
			{/if}
		</div>
	</fieldset>

{:else if plan}
	<ResolvingCard {plan} {players} error={resError}>
		{#snippet against()}
			{#if targetPlan}
				against <PlayerName {players} id={targetPlan.preparer_id} />'s {PLAN_SHORT[targetPlan.plan_type] ?? targetPlan.plan_type} (row {targetPlan.row_number})
			{:else}
				against an unknown plan
			{/if}
		{/snippet}

		<!-- Before the dice land: how hard the roll is (the target plan's difficulty plus the
		     power gap), and what each of the four options does against THIS target. After,
		     the draft's cards carry the same descriptions. -->
		{#if diceNotYetLanded(plan, ctx)}
			<PlanDifficulty {plan} {ctx} />
			{#if targetPlan}
				<Buffet
					tabs={demandBuffet(targetPlan.plan_type, { demander: DEMANDER_SLOT, target: TARGET_SLOT })}
					slots={{ players, ids: slotIDs }}
				/>
			{/if}
		{/if}

		<!-- While the dice are out the roll is the open step and carries its own heading,
		     so there is nothing to say until it lands. -->
		{#if rollOutcome === 'make'}
			<!-- ── Draft picker ───────────────────────────────────────────── -->
			<div class="choices-section">
				<p class="choices-header">The draft</p>
				<p class="choices-note">{draftChoices.length} of 4 picked.</p>

				{#if draftChoices.length > 0}
					<!-- Each pick so far is a finished step: one line, its picker's shape in front. -->
					<div class="done-steps">
						{#each draftChoices as c (c.option)}
							<FinishedStep>
								{#snippet mark()}
									<PlayerShape player={players.find(p => p.id === c.player_id)} size={16} />
								{/snippet}
								<PlayerName {players} id={c.player_id} />
								picked {(DEMAND_OPTIONS as string[]).includes(c.option)
									? optionParts(c.option as DemandOption).title : c.option}
							</FinishedStep>
						{/each}
					</div>
				{/if}

				{#if !draftComplete}
					{#if amNextPicker}
						{#if allRemainingInert}
							<p class="choices-note">None of what's left does anything against this plan — pick whichever.</p>
						{/if}
						<div class="option-list">
							{#each optionViews as v (v.option)}
								{@const opt = v.option}
								{@const parts = optionParts(opt)}
								{@const line = optionLine(opt)}
								{#snippet effect()}<SlotText text={line} {players} ids={slotIDs} />{/snippet}
								<OptionCard
									title={parts.title}
									description={line ? effect : undefined}
									selected={pickedOption === opt}
									aria-disabled={v.disabled}
									onclick={() => { pickedOption = pickAfterTap(pickedOption, v); }}
								/>
							{/each}
						</div>
						<button class="action-btn primary" onclick={submitDraftPick}
							disabled={draftBusy || pickedOption == null}>
							{draftBusy ? '…' : 'Pick option'}
						</button>
						<EndsNote show={draftChoices.length === 3}
							text="This is the last pick: the draft ends and Make Demands resolves when you submit." />
					{:else}
						<!-- Everyone else sees the board the next player picks from: the four cards,
						     greyed out and inert, in the third person. The options still on offer carry
						     the same per-target lines as the picker's; a taken one says who holds it.
						     Built from the draft's picks (in resolution_data) and the target plan, both
						     public; the next picker's own tap is local state nobody else is sent. -->
						<fieldset class="resolve-mirror-wrap resolve-mirror" disabled>
							{#if allRemainingInert}
								<p class="choices-note">None of what's left does anything against this plan.</p>
							{/if}
							<div class="option-list">
								{#each DEMAND_OPTIONS as opt (opt)}
									{@const parts = optionParts(opt)}
									{@const holder = winners[opt]}
									{#snippet takenBy()}Taken by <PlayerName {players} id={holder} />{/snippet}
									{@const line = optionLine(opt)}
									{#snippet effect()}<SlotText text={line} {players} ids={slotIDs} />{/snippet}
									{#if holder != null}
										<OptionCard title={parts.title} description={takenBy}
											selected theirs={holder !== currentPlayerID} disabled />
									{:else}
										<OptionCard title={parts.title} disabled description={line ? effect : undefined} />
									{/if}
								{/each}
							</div>
						</fieldset>
					{/if}
				{:else}
					<p class="choices-note">
						Draft complete. The cross-cutting effects (leverage,
						retarget, perform-steps, keep-assets) now apply to the target plan.
					</p>
					<ul class="resolved-so-far-list">
						{#each DEMAND_OPTIONS as opt}
							<li>
								{opt.replace(/_/g, ' ')}:
								<PlayerName {players} id={winners[opt] ?? null} />
							</li>
						{/each}
					</ul>
				{/if}
			</div>

		{:else if rollOutcome === 'mar'}
			<!-- ── Counter-demand picker ──────────────────────────────────── -->
			<div class="choices-section">
				{#if counterPlaced}
					<p class="choices-note">
						Counter-demand recorded. Awaiting completion of this demand plan.
					</p>
				{:else if amCounterTarget}
					<p class="choices-note">
						The demand was marred. You may place a free counter-demand against
						one of <PlayerName {players} id={plan.preparer_id} />'s plans, or defer it
						to whichever plan they prepare next.
					</p>
					<div class="option-list">
						{#each counterTargetablePlans as p}
							<OptionCard
								title="{PLAN_SHORT[p.plan_type] ?? p.plan_type} (row {p.row_number})"
								selected={counterChoice === p.id}
								onclick={() => { counterChoice = p.id; }}
							/>
						{/each}
						{#snippet deferTitle()}Defer — counter the next plan <PlayerName {players} id={plan.preparer_id} /> prepares{counterTargetablePlans.length === 0 ? ' (no eligible plans yet)' : ''}{/snippet}
						<OptionCard
							title={deferTitle}
							selected={counterChoice === 'defer'}
							onclick={() => { counterChoice = 'defer'; }}
						/>
					</div>
					<button class="action-btn primary" onclick={submitCounter}
						disabled={counterBusy || counterChoice == null}>
						{counterBusy ? '…' : 'Place counter-demand'}
					</button>
					<EndsNote text="This is the last step: Make Demands resolves when you submit." />
				{/if}
			</div>
		{/if}

		{#if canComplete && plan != null && currentPlayerID === plan.preparer_id}
			<button class="action-btn primary" onclick={onComplete} disabled={resBusy}>
				{resBusy ? '…' : 'Complete plan'}
			</button>
		{/if}
	</ResolvingCard>
{/if}
