<!-- Propaganda/CreateArtifact.svelte
  Author the societal-shift artifact (the choice actor). A made plan requires it:
  create-artifact creates the artifact under the chosen name in one transaction (no
  placeholder), and it gates completion until it exists. The make also asks the player to
  "describe the changes that come from this": that narration rides in the same request as
  the artifact, so there is no second gate for it (principle 3). Book p.58.
-->
<script lang="ts">
	import { createArtifact, type Plan } from '#lib/api/index.js';
	import AssetCreationForm from '../../AssetCreationForm.svelte';
	import EndsNote from '../shared/EndsNote.svelte';
	import type { PlanContext } from '../types';
	import { LAST_STEP_TEXT, type PropagandaScene } from './shared';
	import { TEXT_LIMITS } from '#lib/textLimits.js';

	let {
		ctx,
		plan,
		scene,
		error = $bindable(''),
	}: {
		ctx: PlanContext;
		plan: Plan;
		scene: PropagandaScene;
		/** The panel's error line (ResolvingCard draws it). */
		error?: string;
	} = $props();

	const gameID = $derived(ctx.gameID);
	const onPlansChanged = $derived(ctx.onPlansChanged);

	let changesText = $state('');
	let artifactName = $state('');
	let artifactMarginalia = $state('');
	let nameBusy = $state(false);
	async function submitArtifactName(p: Plan) {
		if (nameBusy || !changesText.trim() || !artifactName.trim() || !artifactMarginalia.trim()) return;
		nameBusy = true;
		error = '';
		try {
			await createArtifact(p.id, changesText.trim(), artifactName.trim(), [artifactMarginalia.trim()]);
			changesText = '';
			artifactName = '';
			artifactMarginalia = '';
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not author the artifact.';
		} finally {
			nameBusy = false;
		}
	}
</script>

<div class="plan-form">
	<p class="choices-header">Your message sets society ablaze</p>
	<p class="choices-note">
		Describe the changes that come from this, and create an artifact that embodies the shift in society.
	</p>
	<label class="form-label">
		<span class="form-label-text">The changes society undergoes</span>
		<textarea
			rows={3}
			bind:value={changesText}
			class="form-textarea"
			maxlength={TEXT_LIMITS.LONG_TEXT}
			disabled={nameBusy}
			placeholder="How is the realm different now?"></textarea>
	</label>
	<AssetCreationForm
		{gameID}
		assetType="artifact"
		bind:name={artifactName}
		bind:marginalia={artifactMarginalia}
		disabled={nameBusy}
	/>
	<button
		class="action-btn primary"
		onclick={() => submitArtifactName(plan)}
		disabled={nameBusy || !changesText.trim() || !artifactName.trim() || !artifactMarginalia.trim()}
	>
		{nameBusy ? '…' : 'Create artifact'}
	</button>
	<EndsNote show={scene.stepsOwed === 1} text={LAST_STEP_TEXT} />
</div>
