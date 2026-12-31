<!-- Demand/PrepForm.svelte
  Prep for Make Demands: pick a target plan from the public record. The demand lands on
  the target's row, slotted in immediately before it (so it resolves first within the
  row); the picker shows that to the preparer.
-->
<script lang="ts">
	import { onDestroy } from 'svelte';
	import { preparePlan } from '#lib/api/index.js';
	import { afterFailedMove } from '#lib/plans/stepError.js';
	import { useSavedPrepText } from '#lib/savedText.svelte.js';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import DifficultyList from '../DifficultyList.svelte';
	import { demandPreview } from '#lib/plans/difficulty.js';
	import { parseMakeIntroductionsData } from '#lib/plans/resolutionData/make_introductions.js';
	import { readerOf } from '#lib/plans/copyContext.js';
	import FormField from '../FormField.svelte';
	import { PLAN_SHORT, demandedPlanIDs } from '../shared';
	import type { PlanContext } from '../types';
	import type { Plan } from '#lib/api/index.js';
	import { TEXT_LIMITS } from '#lib/textLimits.js';

	let { ctx }: { ctx: PlanContext } = $props();

	const gameID = $derived(ctx.gameID);
	const players = $derived(ctx.players);
	const currentPlayerID = $derived(ctx.currentPlayerID);
	const plans = $derived(ctx.plans);
	const onPlanPrepared = $derived(ctx.onPlanPrepared);

	// A watcher draws the broadcast draft and owns no state: see `readOnly` in types.ts.
	const readOnly = $derived(ctx.readOnly);
	const prepDraft = $derived(
		ctx.prepDraft as {
			target_plan_id?: number | null;
			notes?: string;
		} | null,
	);

	// A plan is targetable iff it is not the preparer's own, not Make War, not
	// another demand, still pending, has a row, and has not already spent its one
	// demand slot (demandedPlanIDs — a resolved demand still holds it). Must
	// stay in lockstep with the server-side filter in
	// mdHandler.CheckPrepEligibility / ValidatePreparation
	// (handler/plan_make_demands.go) — the eligibility endpoint uses that
	// filter to grey out the Make Demands card when this list would be empty.
	const targetablePlans = $derived.by(() => {
		const targetedSet = demandedPlanIDs(plans);
		return plans.filter(
			(p) =>
				p.plan_type !== 'make_demands' && // demand-on-demand: rejected server-side (Stage-4 routes can't service it)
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

	// One row per plan that can be demanded against, each with the difficulty the demand
	// would roll at (the target's own, plus the gap in power). A liaison has no roll, so
	// with no gap the difficulty is 1, the lowest there is (decisions, "Difficulty without
	// status": a demand on a Clandestinely Liaise), and nothing on the piece would say why:
	// a few words do, in this list only.
	const targetRows = $derived(
		targetablePlans.map((p) => {
			const view = demandPreview(p, currentPlayerID, {
				plans,
				assets: ctx.assets,
				rankings: ctx.rankings,
				activeRoll: ctx.activeRoll,
			});
			const unexplained = p.plan_type === 'clandestinely_liaise' && view?.pushes.length === 0;
			return {
				id: p.id,
				view,
				subtitle: `Row ${p.row_number}`,
				by: p.preparer_id,
				reason: noRankReason(p),
				note: unexplained ? 'This plan has no roll of its own' : undefined,
			};
		}),
	);

	// The two targets no rank sets (owner, 2026-12-31). A plan with no peers recorded counts as
	// one, as the server does.
	function noRankReason(p: Plan): string | undefined {
		if (p.plan_type === 'clandestinely_liaise') return 'No roll';
		if (p.plan_type !== 'make_introductions') return undefined;
		const peers = Math.max(parseMakeIntroductionsData(p).peer_count ?? 0, 1);
		return `${peers} ${peers === 1 ? 'peer' : 'peers'}`;
	}

	let targetPlanID = $state<number | null>(null);
	const prepNotes = useSavedPrepText(() => ctx, 'make_demands');
	let prepBusy = $state(false);
	let prepError = $state('');

	async function submitPrep() {
		// A copy's button is inert (copyGuard); this is the belt over it: a watcher never submits.
		if (readOnly || prepBusy) return;
		if (targetPlanID == null) {
			prepError = 'Pick a target plan.';
			return;
		}
		const notes = prepNotes.value.trim();
		if (notes === '') {
			prepError = 'Write your reason.';
			return;
		}
		prepBusy = true;
		prepError = '';
		try {
			const sent = prepNotes.sending();
			await preparePlan(gameID, {
				plan_type: 'make_demands',
				target_plan_id: targetPlanID,
				preparation_notes: notes,
			});
			targetPlanID = null;
			sent();
			onPlanPrepared();
		} catch (e) {
			prepError = e instanceof Error ? e.message : 'Could not prepare demand.';
			await afterFailedMove(e, ctx.onPlansChanged);
		} finally {
			prepBusy = false;
		}
	}

	$effect(() => {
		if (!readOnly) return;
		targetPlanID = prepDraft?.target_plan_id ?? null;
		prepNotes.value = prepDraft?.notes ?? '';
	});
	let emitTimer: ReturnType<typeof setTimeout> | null = null;
	$effect(() => {
		if (readOnly) return;
		void targetPlanID;
		void prepNotes.value;
		if (emitTimer) clearTimeout(emitTimer);
		emitTimer = setTimeout(() => {
			emitTimer = null;
			ctx.emitPrepDraft({ target_plan_id: targetPlanID, notes: prepNotes.value });
		}, 150);
	});
	onDestroy(() => {
		if (emitTimer) clearTimeout(emitTimer);
	});
</script>

<fieldset class="plan-form-fieldset">
	<div class="plan-form">
		{#if prepError}<ErrorText message={prepError} variant="panel" />{/if}

		{#if targetablePlans.length === 0}
			<!-- Backstop only: the eligibility endpoint (mdNoTargetReason,
			     handler/plan_make_demands.go) normally greys out the card
			     before this panel can open. Reachable if the board changed
			     after eligibility was fetched. -->
			<p class="muted">
				No plan on the public record can be demanded against right now (own plans, other demands, Make War,
				resolving/resolved, and already-demanded plans are excluded).
			</p>
		{:else}
			<!-- A list of rows, not a native select: the browser draws its own list, in its own
			     colours, and a phone opens it as a system sheet. -->
			<FormField label="Target plan">
				<DifficultyList
					items={targetRows}
					{players}
					selected={targetPlanID}
					onSelect={(id) => (targetPlanID = targetPlanID === id ? null : id)}
					theirs={readOnly}
					readerID={readerOf(ctx)}
				>
					{#snippet title(id)}
						{const plan = $derived(targetablePlans.find((p) => p.id === id))}
						{#if plan}<span>{PLAN_SHORT[plan.plan_type] ?? plan.plan_type}</span>{/if}
					{/snippet}
				</DifficultyList>
			</FormField>

			<label class="form-label">
				<span class="form-label-text">Reason</span>
				<textarea
					rows={3}
					bind:value={prepNotes.value}
					class="form-textarea"
					maxlength={TEXT_LIMITS.NARRATIVE}
					placeholder="Why are you getting involved? To hinder, to profit, to settle a score?"
					required></textarea>
			</label>

			<!-- A watcher's copy draws the button too, greyed out and inert (round 16: the actor's buttons are drawn, never dropped). -->
			<div class="form-actions">
				<button
					class="action-btn primary"
					onclick={submitPrep}
					disabled={prepBusy || targetPlanID == null || !prepNotes.value.trim()}
				>
					{prepBusy ? '…' : 'Prepare to Make Demands'}
				</button>
			</div>
		{/if}
	</div>
</fieldset>
