<!-- Decree/Addendum.svelte
  The signatory's addendum (after the amendments; a required step that comes immediately
  before the preparer enacts). A connector — "and" or "but" — and a rider to the law's
  text. The actor is the signatory, or a perform_steps winner when the signatory is the
  preparer.
-->
<script lang="ts">
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import Chip from '#lib/components/shared/Chip.svelte';
	import { setAddendum, type Plan } from '#lib/api/index.js';
	import { TEXT_LIMITS } from '#lib/textLimits.js';
	import EndsNote from '../shared/EndsNote.svelte';
	import { resolutionActorID } from '../shared';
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

	const players = $derived(ctx.players);
	const plans = $derived(ctx.plans);
	const onPlansChanged = $derived(ctx.onPlansChanged);

	const addendum = useSavedPlanText(
		() => ctx,
		() => `${plan.id}:addendum`,
		() => scene.addendum,
	);
	let addendumConnector = $state<'and' | 'but'>('and');
	let addendumBusy = $state(false);
	let lastPlanID = $state<number | null>(null);
	$effect(() => {
		if (plan.id !== lastPlanID) {
			lastPlanID = plan.id;
			if (scene.addendumConnector === 'but') addendumConnector = 'but';
		}
	});
	async function submitAddendum(p: Plan) {
		if (addendumBusy || !addendum.value.trim()) return;
		addendumBusy = true;
		const report = reportFor();
		report('');
		try {
			const text = addendum.value.trim();
			const sent = addendum.sending();
			await setAddendum(p.id, text, addendumConnector);
			sent();
			onPlansChanged();
		} catch (e) {
			report(e instanceof Error ? e.message : 'Could not place addendum.');
			await afterFailedMove(e, onPlansChanged);
		} finally {
			addendumBusy = false;
		}
	}
</script>

<div class="plan-form">
	<div class="decree-title-block">
		<p class="choices-header">The addendum</p>
		<!-- "A rider", never "your": it goes under the signatory's name, which is said beside the field
		     (design principle 10's worked case). -->
		<p class="ft-prompt">Add a rider to the final law's text.</p>
	</div>
	<div class="chip-row">
		<Chip selected={addendumConnector === 'and'} onclick={() => (addendumConnector = 'and')}>and</Chip>
		<Chip selected={addendumConnector === 'but'} onclick={() => (addendumConnector = 'but')}>but</Chip>
	</div>
	<RecordField>
		<label class="form-label">
			<textarea
				rows={2}
				bind:value={addendum.value}
				class="form-textarea"
				maxlength={TEXT_LIMITS.LONG_TEXT}
				placeholder="a simple phrase."></textarea>
		</label>
		{#snippet hint()}
			<p class="choices-note muted">Signed by <PlayerName {players} id={scene.signatoryID} reader /></p>
		{/snippet}
	</RecordField>
	<button
		class="action-btn primary"
		onclick={() => submitAddendum(plan)}
		disabled={addendumBusy || !addendum.value.trim()}
	>
		{addendumBusy ? '…' : 'Place addendum'}
	</button>
	<EndsNote>
		This places the addendum. <PlayerName {players} id={resolutionActorID(plan, plans)} /> enacts the law next.
	</EndsNote>
</div>
