<!-- Histories/PrepForm.svelte
  Prep: notes only (the historical problem).
-->
<script lang="ts">
	import { onDestroy } from 'svelte';
	import { preparePlan } from '#lib/api/index.js';
	import { afterFailedMove } from '#lib/plans/stepError.js';
	import { useSavedPrepText } from '#lib/savedText.svelte.js';
	import type { PlanContext } from '../types';
	import DifficultyPiece from '../shared/DifficultyPiece.svelte';
	import { MAX_DIFFICULTY, ownRankView } from '#lib/plans/difficulty.js';
	import { TEXT_LIMITS } from '#lib/textLimits.js';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';

	let { ctx }: { ctx: PlanContext } = $props();

	const gameID = $derived(ctx.gameID);
	const onPlanPrepared = $derived(ctx.onPlanPrepared);

	// Prep-draft mirroring (Layer 2).
	// A watcher draws the broadcast draft and owns no state: see `readOnly` in types.ts.
	const readOnly = $derived(ctx.readOnly);
	const prepDraft = $derived(ctx.prepDraft as { notes?: string } | null);

	const prepNotes = useSavedPrepText(() => ctx, 'chronicle_histories');
	let prepBusy = $state(false);
	// The preparer's own rank, on a copy as on their own form.
	const view = $derived(ownRankView('chronicle_histories', ctx.currentPlayerID, ctx.rankings));
	let prepError = $state('');

	async function submitPrep() {
		// A copy's button is inert (copyGuard); this is the belt over it: a watcher never submits.
		if (readOnly || prepBusy) return;
		if (!prepNotes.value.trim()) {
			prepError = 'Describe your area of study.';
			return;
		}
		prepBusy = true;
		prepError = '';
		try {
			const sent = prepNotes.sending();
			await preparePlan(gameID, {
				plan_type: 'chronicle_histories',
				preparation_notes: prepNotes.value.trim(),
			});
			sent();
			onPlanPrepared();
		} catch (e) {
			prepError = e instanceof Error ? e.message : 'Could not prepare plan.';
			await afterFailedMove(e, ctx.onPlansChanged);
		} finally {
			prepBusy = false;
		}
	}

	$effect(() => {
		if (readOnly) prepNotes.value = prepDraft?.notes ?? '';
	});
	let emitTimer: ReturnType<typeof setTimeout> | null = null;
	$effect(() => {
		if (readOnly) return;
		void prepNotes.value;
		if (emitTimer) clearTimeout(emitTimer);
		emitTimer = setTimeout(() => {
			emitTimer = null;
			ctx.emitPrepDraft({ notes: prepNotes.value });
		}, 150);
	});
	onDestroy(() => {
		if (emitTimer) clearTimeout(emitTimer);
	});
</script>

<fieldset class="plan-form-fieldset">
	<div class="plan-form">
		{#if prepError}<ErrorText message={prepError} variant="panel" />{/if}
		{#if view}
			<div class="prep-field">
				<DifficultyPiece {view} players={ctx.players} />
				<!-- The roll is set at the higher of the Knowledge rank and the artifacts invoked
				     (game/difficulty.go). 6 is the most there is, so there it can't rise. -->
				{#if view.value < MAX_DIFFICULTY}
					<p class="choices-note">
						If more than {view.value}
						{view.value === 1 ? 'artifact is' : 'artifacts are'} invoked, it rises to match.
					</p>
				{/if}
			</div>
		{/if}
		<label class="form-label">
			<span class="form-label-text">Area of study</span>
			<textarea
				rows={3}
				bind:value={prepNotes.value}
				class="form-textarea"
				maxlength={TEXT_LIMITS.NARRATIVE}
				placeholder="What problem are you looking to the past to solve? A feud, a curse, a lost claim?"
				required></textarea>
		</label>
		<!-- A watcher's copy draws the button too, greyed out and inert (round 16: the actor's buttons are drawn, never dropped). -->
		<div class="form-actions">
			<button class="action-btn primary" onclick={submitPrep} disabled={prepBusy || !prepNotes.value.trim()}>
				{prepBusy ? '…' : 'Prepare to Chronicle Histories'}
			</button>
		</div>
	</div>
</fieldset>
