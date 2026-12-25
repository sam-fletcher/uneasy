<!-- Histories/PreRoll.svelte
  Pre-roll: choose artifacts + set the scene, cast in one submit. Everyone sees the same UI;
  non-preparers see it read-only (no live selection).

  The preparer checkboxes the artifacts to invoke (the difficulty meter updates live from the
  ticks, held by the panel in `picks`), writes the scene, then submits once: the server
  records the invocations, posts the scene as the preparer's narration, and casts the dice.
-->
<script lang="ts">
	import { castChronicleRoll, type Plan } from '#lib/api/index.js';
	import CardPicker from '../CardPicker.svelte';
	import FormField from '../FormField.svelte';
	import RecordField from '#lib/components/shared/RecordField.svelte';
	import type { PlanContext } from '../types';
	import type { ChronicleScene } from './shared';
	import type { InvokePicks } from './picks.svelte';
	import { TEXT_LIMITS } from '#lib/textLimits.js';
	import { useSavedPlanText } from '#lib/savedText.svelte.js';

	let {
		ctx,
		plan,
		scene,
		picks,
		error = $bindable(''),
	}: {
		ctx: PlanContext;
		plan: Plan;
		scene: ChronicleScene;
		picks: InvokePicks;
		/** The panel's error line (ResolvingCard draws it). */
		error?: string;
	} = $props();

	const players = $derived(ctx.players);
	const onRollCreated = $derived(ctx.onRollCreated);
	const onPlansChanged = $derived(ctx.onPlansChanged);

	const sceneText = useSavedPlanText(
		() => ctx,
		() => `${plan.id}:preroll`,
	);
	let preRollBusy = $state(false);

	async function submitPreRoll(p: Plan) {
		if (preRollBusy) return;
		preRollBusy = true;
		error = '';
		try {
			const sent = sceneText.sending();
			const res = await castChronicleRoll(p.id, picks.selected, sceneText.value.trim());
			if (res.roll) onRollCreated(res.roll);
			picks.selected = [];
			sent();
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not set the scene.';
		} finally {
			preRollBusy = false;
		}
	}
</script>

<div class="choices-section plan-form">
	<CardPicker
		label="Invoke artifacts to shed light on (more than the knowledge rank raises the difficulty)"
		items={scene.allArtifacts}
		{players}
		emptyMessage="No artifacts available to invoke."
		showOwner
		multi
		selectedMulti={picks.selected}
		onSelectMulti={(ids) => (picks.selected = ids)}
	/>
	<!-- What the scene from the past says, later play has to agree with, so it carries the record's
	     link (DECISIONS "Laws, rumors and tones while writing"). -->
	<RecordField>
		<FormField label="Set the scene (this goes to the chat)">
			<textarea
				rows={3}
				bind:value={sceneText.value}
				class="form-textarea"
				maxlength={TEXT_LIMITS.LONG_TEXT}
				placeholder="Describe the moment from the past you're shedding light on…"
				disabled={!scene.isPreparer}
				required></textarea>
		</FormField>
	</RecordField>
	{#if scene.isPreparer}
		<button
			class="action-btn primary"
			onclick={() => submitPreRoll(plan)}
			disabled={preRollBusy || !sceneText.value.trim()}
		>
			{preRollBusy ? '…' : 'Set the scene & gather your dice'}
		</button>
	{/if}
</div>
