<!-- Seek/DeclareTruth.svelte
  Sub-step: declare something true about the world. Only the choice actor gets the
  button; everyone else sees the box greyed out.
-->
<script lang="ts">
	import { declareTruth, type Plan } from '#lib/api/index.js';
	import { afterFailedMove } from '#lib/plans/stepError.js';
	import RecordField from '#lib/components/shared/RecordField.svelte';
	import EndsNote from '../shared/EndsNote.svelte';
	import type { PlanContext } from '../types';
	import { LAST_STEP_TEXT as lastText, type SeekScene } from './shared';
	import type { SeekDrafts } from './drafts.svelte';
	import { TEXT_LIMITS } from '#lib/textLimits.js';
	import { sentUnlessEdited } from '#lib/plans/unansweredMove.svelte.js';

	let {
		ctx,
		plan,
		scene,
		drafts,
		error = $bindable(''),
	}: {
		ctx: PlanContext;
		plan: Plan;
		scene: SeekScene;
		drafts: SeekDrafts;
		/** The panel's error line (ResolvingCard draws it). */
		error?: string;
	} = $props();

	const onPlansChanged = $derived(ctx.onPlansChanged);

	const canSubflow = $derived(scene.amChoiceActor);

	let dtBusy = $state(false);
	async function submitDeclareTruth(p: Plan) {
		if (dtBusy || !drafts.dtText.trim()) return;
		dtBusy = true;
		error = '';
		try {
			const sent = drafts.texts.truth.sending();
			const text = drafts.dtText.trim();
			const step = drafts.owed.truth.sent(scene.done.truth, text, sentUnlessEdited(drafts.texts.truth), {
				draft: drafts.texts.truth,
				compared: true,
			});
			const { done } = await declareTruth(p.id, text, step);
			drafts.owed.truth.answered(done);
			sent();
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not declare truth.';
			drafts.owed.truth.failed(e);
			await afterFailedMove(e, onPlansChanged);
		} finally {
			dtBusy = false;
		}
	}
</script>

<div class="plan-form">
	<p class="choices-header">Declare something true</p>
	<p class="choices-note">{scene.dtRemaining} remaining.</p>
	<p class="choices-note">It can't contradict any truth already known to the table.</p>
	<RecordField>
		<label class="form-label">
			The truth you declare
			<textarea
				rows={2}
				bind:value={drafts.dtText}
				class="form-textarea"
				maxlength={TEXT_LIMITS.NARRATIVE}
				placeholder="Declare something true about the world…"></textarea>
		</label>
	</RecordField>
	{#if canSubflow}
		<button
			class="action-btn primary"
			onclick={() => submitDeclareTruth(plan)}
			disabled={dtBusy || !drafts.dtText.trim()}
		>
			{dtBusy ? '…' : 'Declare truth'}
		</button>
		<EndsNote show={scene.totalOwed === 1} text={lastText} />
	{/if}
</div>
