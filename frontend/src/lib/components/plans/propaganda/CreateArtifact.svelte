<!-- Propaganda/CreateArtifact.svelte
  Author the societal-shift artifact (the choice actor). A made plan requires it:
  create-artifact creates the artifact under the chosen name in one transaction (no
  placeholder), and it gates completion until it exists. The make also asks the player to
  "describe the changes that come from this": that narration rides in the same request as
  the artifact, so there is no second gate for it (principle 3). Book p.58.
-->
<script lang="ts">
	import { createArtifact, type Plan } from '#lib/api/index.js';
	import { afterFailedMove } from '#lib/plans/stepError.js';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import RecordField from '#lib/components/shared/RecordField.svelte';
	import AssetCreationForm from '../../AssetCreationForm.svelte';
	import EndsNote from '../shared/EndsNote.svelte';
	import type { PlanContext } from '../types';
	import { LAST_STEP_TEXT, type PropagandaScene } from './shared';
	import { TEXT_LIMITS } from '#lib/textLimits.js';
	import { planActors } from '../shared';
	import DemandHandBeside from '../demand/DemandHandBeside.svelte';
	import { sendingAll, useSavedPlanText } from '#lib/savedText.svelte.js';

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
	const players = $derived(ctx.players);
	// The artifact goes to whoever receives the plan's assets: the keep-assets winner when a
	// Make Demands has one, else the preparer (the server's AssetRecipientForPlan).
	const recipientID = $derived(planActors(plan, ctx.plans).recipientID);

	const changesText = useSavedPlanText(
		() => ctx,
		() => `${plan.id}:artifact:changes`,
	);
	const artifactName = useSavedPlanText(
		() => ctx,
		() => `${plan.id}:artifact:name`,
	);
	const artifactMarginalia = useSavedPlanText(
		() => ctx,
		() => `${plan.id}:artifact:marginalia`,
	);
	let nameBusy = $state(false);
	async function submitArtifactName(p: Plan) {
		if (nameBusy || !changesText.value.trim() || !artifactName.value.trim() || !artifactMarginalia.value.trim()) return;
		nameBusy = true;
		error = '';
		try {
			const sent = sendingAll(changesText, artifactName, artifactMarginalia);
			await createArtifact(p.id, changesText.value.trim(), artifactName.value.trim(), [
				artifactMarginalia.value.trim(),
			]);
			sent();
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not author the artifact.';
			await afterFailedMove(e, onPlansChanged);
		} finally {
			nameBusy = false;
		}
	}
</script>

<div class="plan-form">
	<!-- The message is the preparer's; the stand-in who writes this form for them is not its author. -->
	<!-- A make has no pick to put the demand hand beside: it applies itself (PickOptions), so the
	     hand sits on the step that creates the asset. -->
	<DemandHandBeside {plan} plans={ctx.plans} {players} gain="spread_propaganda/make/create_artifact">
		<p class="choices-header">
			<PlayerName {players} id={plan.preparer_id} reader possessive start /> message sets society ablaze
		</p>
	</DemandHandBeside>
	<p class="choices-note">
		Describe the changes that come from this, and create an artifact that embodies the shift in society. The artifact
		goes to <PlayerName {players} id={recipientID} reader />.
	</p>
	<RecordField>
		<label class="form-label">
			<span class="form-label-text">The changes society undergoes</span>
			<textarea
				rows={3}
				bind:value={changesText.value}
				class="form-textarea"
				maxlength={TEXT_LIMITS.LONG_TEXT}
				disabled={nameBusy}
				placeholder="How is the realm different now?"></textarea>
		</label>
	</RecordField>
	<AssetCreationForm
		{gameID}
		assetType="artifact"
		bind:name={artifactName.value}
		bind:marginalia={artifactMarginalia.value}
		disabled={nameBusy}
		forOther={recipientID !== ctx.currentPlayerID}
	/>
	<button
		class="action-btn primary"
		onclick={() => submitArtifactName(plan)}
		disabled={nameBusy || !changesText.value.trim() || !artifactName.value.trim() || !artifactMarginalia.value.trim()}
	>
		{nameBusy ? '…' : 'Create artifact'}
	</button>
	<EndsNote show={scene.stepsOwed === 1} text={LAST_STEP_TEXT} />
</div>
