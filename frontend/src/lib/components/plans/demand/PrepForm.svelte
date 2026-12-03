<!-- Demand/PrepForm.svelte
  Prep for Make Demands: pick a target plan from the public record. The demand lands on
  the target's row, slotted in immediately before it (so it resolves first within the
  row); the picker shows that to the preparer.
-->
<script lang="ts">
	import { onDestroy } from 'svelte';
	import { preparePlan } from '$lib/api';
	import PlayerName from '$lib/components/shared/PlayerName.svelte';
	import ErrorText from '$lib/components/shared/ErrorText.svelte';
	import OptionCard from '$lib/components/shared/OptionCard.svelte';
	import FormField from '../FormField.svelte';
	import { PLAN_SHORT, demandedPlanIDs } from '../shared';
	import type { PlanContext } from '../types';
	import { TEXT_LIMITS } from '$lib/textLimits';

	let { ctx }: { ctx: PlanContext } = $props();

	const gameID = $derived(ctx.gameID);
	const players = $derived(ctx.players);
	const currentPlayerID = $derived(ctx.currentPlayerID);
	const plans = $derived(ctx.plans);
	const onPlanPrepared = $derived(ctx.onPlanPrepared);

	// The viewer is not the preparer (a copy of the preparer's form, drawn AS them: PlanPanel's
	// copyOfID, so `ctx.currentPlayerID` is the preparer). Decided from the real viewer, so it
	// stays: only the preparer owns the form's state and emits the live draft; everyone else
	// reads the broadcast draft, and its picks are drawn grey (`theirs`). It does not make the
	// controls inert (copyGuard does, on the whole preparation step) or change a word on the screen.
	const readOnly = $derived(ctx.readOnly);
	const prepDraft = $derived(ctx.prepDraft as {
		target_plan_id?: number | null;
		notes?: string;
	} | null);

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
			p.preparer_id !== currentPlayerID &&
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

	async function submitPrep() {
		// A copy's button is inert (copyGuard); this is the belt over it: a watcher never submits.
		if (readOnly || prepBusy) return;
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
		if (readOnly) return;
		void targetPlanID; void prepNotes;
		if (emitTimer) clearTimeout(emitTimer);
		emitTimer = setTimeout(() => {
			emitTimer = null;
			ctx.emitPrepDraft({ target_plan_id: targetPlanID, notes: prepNotes });
		}, 150);
	});
	onDestroy(() => { if (emitTimer) clearTimeout(emitTimer); });
</script>

<fieldset class="plan-form-fieldset">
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
			     picker is), not a native select: the browser draws its own list, in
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

			<!-- A watcher's copy draws the button too, greyed out and inert (round 16: the actor's buttons are drawn, never dropped). -->
			<div class="form-actions">
				<button class="action-btn primary" onclick={submitPrep}
					disabled={prepBusy || targetPlanID == null || !prepNotes.trim()}>
					{prepBusy ? '…' : 'Prepare Make Demands'}
				</button>
			</div>
		{/if}
	</div>
</fieldset>
