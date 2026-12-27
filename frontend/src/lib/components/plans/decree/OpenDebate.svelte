<!-- Decree/OpenDebate.svelte
  Step 1 of the council meeting: the preparer finalizes the decree's text and opens the
  debate (which posts the proposed law to the chat). Everyone else sees this same screen
  as a copy of the preparer's (the panel is drawn as them: ctx.currentPlayerID).

  A textbox pre-populated with the drafted decree; the preparer edits it as desired.
  The text is the step's own: it is on screen exactly while the debate is unopened.
-->
<script lang="ts">
	import { startDebate, type Plan } from '#lib/api/index.js';
	import { TEXT_LIMITS } from '#lib/textLimits.js';
	import type { PlanContext } from '../types';
	import type { DecreeScene } from './shared';
	import { afterFailedMove } from '#lib/plans/stepError.js';
	import { useSavedPlanText } from '#lib/savedText.svelte.js';
	import RecordField from '#lib/components/shared/RecordField.svelte';

	let {
		ctx,
		plan,
		scene,
		reportFor,
	}: {
		ctx: PlanContext;
		plan: Plan;
		scene: DecreeScene;
		/** Writes the panel's error line, for the step the request was sent from. */
		reportFor: () => (text: string) => void;
	} = $props();

	const onPlansChanged = $derived(ctx.onPlansChanged);

	// Opens on the law's text so far, else the preparation note's sketch of it.
	const debate = useSavedPlanText(
		() => ctx,
		() => `${plan.id}:debate`,
		() => scene.lawText || (plan.preparation_notes ?? ''),
	);
	let debateBusy = $state(false);
	async function submitStartDebate(p: Plan) {
		if (debateBusy || !debate.value.trim()) return;
		debateBusy = true;
		const report = reportFor();
		report('');
		try {
			const sent = debate.sending();
			await startDebate(p.id, debate.value.trim());
			sent();
			onPlansChanged();
		} catch (e) {
			report(e instanceof Error ? e.message : 'Could not open the debate.');
			await afterFailedMove(e, onPlansChanged);
		} finally {
			debateBusy = false;
		}
	}
</script>

{#if scene.isPreparer}
	<div class="plan-form">
		<div class="decree-title-block">
			<p class="choices-header">The decree</p>
			<p class="ft-prompt">Decide the text of the law you're proposing, then open the debate.</p>
		</div>
		<RecordField>
			<label class="form-label">
				<textarea
					rows={4}
					bind:value={debate.value}
					class="form-textarea"
					maxlength={TEXT_LIMITS.LONG_TEXT}
					placeholder="The decree's text…"></textarea>
			</label>
		</RecordField>
		<button
			class="action-btn primary"
			onclick={() => submitStartDebate(plan)}
			disabled={debateBusy || !debate.value.trim()}
		>
			{debateBusy ? '…' : 'Open the debate'}
		</button>
	</div>
{/if}
