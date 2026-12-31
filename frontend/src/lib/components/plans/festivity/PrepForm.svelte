<!-- Festivity/PrepForm.svelte
  Describes the event type as the prep notes. Notes are required.
-->
<script lang="ts">
	import '#lib/components/shared/actionButton.css';
	import { onDestroy } from 'svelte';
	import { preparePlan } from '#lib/api/index.js';
	import { afterFailedMove } from '#lib/plans/stepError.js';
	import { useSavedPrepText } from '#lib/savedText.svelte.js';
	import type { PlanContext } from '../types';
	import DifficultyPiece from '../shared/DifficultyPiece.svelte';
	import { ownRankView } from '#lib/plans/difficulty.js';
	import { TEXT_LIMITS } from '#lib/textLimits.js';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import { readsAsYou } from '#lib/plans/copyContext.js';

	let { ctx }: { ctx: PlanContext } = $props();

	const gameID = $derived(ctx.gameID);
	const onPlanPrepared = $derived(ctx.onPlanPrepared);
	// A watcher draws the broadcast draft and owns no state: see `readOnly` in types.ts.
	const readOnly = $derived(ctx.readOnly);
	const prepDraft = $derived(ctx.prepDraft as { notes?: string } | null);

	const prepNotes = useSavedPrepText(() => ctx, 'host_festivity');
	let prepBusy = $state(false);
	// The preparer's own rank, on a copy as on their own form.
	const view = $derived(ownRankView('host_festivity', ctx.currentPlayerID, ctx.rankings));
	let prepError = $state('');

	async function submitPrep() {
		// A copy's button is inert (copyGuard); this is the belt over it: a watcher never submits.
		if (readOnly || prepBusy) return;
		if (!prepNotes.value.trim()) {
			prepError = 'Describe the event.';
			return;
		}
		prepBusy = true;
		prepError = '';
		try {
			const sent = prepNotes.sending();
			await preparePlan(gameID, {
				plan_type: 'host_festivity',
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
				<DifficultyPiece {view} players={ctx.players} forGuests />
				<!-- Each guest who mars gives the host a make, each who makes a mar, so a harder roll
				     is the host's gain (owner, 2026-12-31). A copy draws the host's name (design
				     principle 10). -->
				<p class="choices-note">
					Guests roll against this, so higher is better for {#if readsAsYou(ctx, ctx.currentPlayerID)}you{:else}<PlayerName
							players={ctx.players}
							id={ctx.currentPlayerID}
						/>{/if}.
				</p>
			</div>
		{/if}
		<label class="form-label">
			<span class="form-label-text">The event</span>
			<textarea
				rows={3}
				bind:value={prepNotes.value}
				class="form-textarea"
				maxlength={TEXT_LIMITS.NARRATIVE}
				placeholder="What are you hosting? A gala, a tournament, a wedding feast, a wake?"
				required></textarea>
		</label>
		<!-- A watcher's copy draws the button too, greyed out and inert (round 16: the actor's buttons are drawn, never dropped). -->
		<div class="form-actions">
			<button class="action-btn primary" onclick={submitPrep} disabled={prepBusy || !prepNotes.value.trim()}>
				{prepBusy ? '…' : 'Prepare to Host Festivity'}
			</button>
		</div>
	</div>
</fieldset>
