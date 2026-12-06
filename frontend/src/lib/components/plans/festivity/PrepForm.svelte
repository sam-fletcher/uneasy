<!-- Festivity/PrepForm.svelte
  Describes the event type as the prep notes. Notes are required.
-->
<script lang="ts">
	import '#lib/components/shared/actionButton.css';
	import { onDestroy } from 'svelte';
	import { preparePlan } from '#lib/api/index.js';
	import type { PlanContext } from '../types';
	import { TEXT_LIMITS } from '#lib/textLimits.js';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';

	let { ctx }: { ctx: PlanContext } = $props();

	const gameID = $derived(ctx.gameID);
	const onPlanPrepared = $derived(ctx.onPlanPrepared);
	// A watcher draws the broadcast draft and owns no state: see `readOnly` in types.ts.
	const readOnly = $derived(ctx.readOnly);
	const prepDraft = $derived(ctx.prepDraft as { notes?: string } | null);

	let prepNotes = $state('');
	let prepBusy = $state(false);
	let prepError = $state('');

	async function submitPrep() {
		// A copy's button is inert (copyGuard); this is the belt over it: a watcher never submits.
		if (readOnly || prepBusy) return;
		if (!prepNotes.trim()) {
			prepError = 'Describe the event.';
			return;
		}
		prepBusy = true;
		prepError = '';
		try {
			await preparePlan(gameID, {
				plan_type: 'host_festivity',
				preparation_notes: prepNotes.trim(),
			});
			prepNotes = '';
			onPlanPrepared();
		} catch (e) {
			prepError = e instanceof Error ? e.message : 'Could not prepare plan.';
		} finally {
			prepBusy = false;
		}
	}

	$effect(() => {
		if (readOnly) prepNotes = prepDraft?.notes ?? '';
	});
	let emitTimer: ReturnType<typeof setTimeout> | null = null;
	$effect(() => {
		if (readOnly) return;
		void prepNotes;
		if (emitTimer) clearTimeout(emitTimer);
		emitTimer = setTimeout(() => {
			emitTimer = null;
			ctx.emitPrepDraft({ notes: prepNotes });
		}, 150);
	});
	onDestroy(() => {
		if (emitTimer) clearTimeout(emitTimer);
	});
</script>

<fieldset class="plan-form-fieldset">
	<div class="plan-form">
		{#if prepError}<ErrorText message={prepError} variant="panel" />{/if}
		<label class="form-label">
			Event type
			<textarea
				rows={3}
				bind:value={prepNotes}
				class="form-textarea"
				maxlength={TEXT_LIMITS.NARRATIVE}
				placeholder="A gala or a ball? A big feast, a hunting party, a tournament?"
				required></textarea>
		</label>
		<!-- A watcher's copy draws the button too, greyed out and inert (round 16: the actor's buttons are drawn, never dropped). -->
		<div class="form-actions">
			<button class="action-btn primary" onclick={submitPrep} disabled={prepBusy || !prepNotes.trim()}>
				{prepBusy ? '…' : 'Prepare Host Festivity'}
			</button>
		</div>
	</div>
</fieldset>
