<!-- Decree/PrepForm.svelte
  Prep: notes (the decree text).
-->
<script lang="ts">
	import { onDestroy } from 'svelte';
	import { preparePlan } from '#lib/api/index.js';
	import { afterFailedMove } from '#lib/plans/stepError.js';
	import { useSavedPrepText } from '#lib/savedText.svelte.js';
	import type { PlanContext } from '../types';
	import DifficultyPiece from '../shared/DifficultyPiece.svelte';
	import { ownRankView } from '#lib/plans/difficulty.js';
	import { TEXT_LIMITS } from '#lib/textLimits.js';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import RecordField from '#lib/components/shared/RecordField.svelte';

	let { ctx }: { ctx: PlanContext } = $props();

	const gameID = $derived(ctx.gameID);
	const onPlanPrepared = $derived(ctx.onPlanPrepared);

	// Prep-draft mirroring (Layer 2). Non-focus viewers read inputs from
	// the broadcast draft; focus emits a snapshot on every change.
	// A watcher draws the broadcast draft and owns no state: see `readOnly` in types.ts.
	const readOnly = $derived(ctx.readOnly);
	const prepDraft = $derived(ctx.prepDraft as { notes?: string } | null);

	const prepNotes = useSavedPrepText(() => ctx, 'propose_decree');
	let prepBusy = $state(false);
	// The preparer's own rank, on a copy as on their own form.
	const view = $derived(ownRankView('propose_decree', ctx.currentPlayerID, ctx.rankings));
	let prepError = $state('');

	async function submitPrep() {
		// A copy's button is inert (copyGuard); this is the belt over it: a watcher never submits.
		if (readOnly || prepBusy) return;
		if (!prepNotes.value.trim()) {
			prepError = 'Write the decree.';
			return;
		}
		prepBusy = true;
		prepError = '';
		try {
			const sent = prepNotes.sending();
			await preparePlan(gameID, {
				plan_type: 'propose_decree',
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

	// Mirror the focus player's draft into local state when read-only,
	// and debounce-broadcast our own snapshot when editing.
	$effect(() => {
		if (!readOnly) return;
		prepNotes.value = prepDraft?.notes ?? '';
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
		{#if view}<DifficultyPiece {view} players={ctx.players} />{/if}
		<RecordField>
			<label class="form-label">
				<span class="form-label-text">Decree</span>
				<textarea
					rows={3}
					bind:value={prepNotes.value}
					class="form-textarea"
					maxlength={TEXT_LIMITS.NARRATIVE}
					placeholder="What law are you drafting? A tax, a ban, a holiday?"
					required></textarea>
			</label>
		</RecordField>
		<!-- A watcher's copy draws the button too, greyed out and inert (round 16: the actor's buttons are drawn, never dropped). -->
		<div class="form-actions">
			<button class="action-btn primary" onclick={submitPrep} disabled={prepBusy || !prepNotes.value.trim()}>
				{prepBusy ? '…' : 'Prepare to Propose Decree'}
			</button>
		</div>
	</div>
</fieldset>
