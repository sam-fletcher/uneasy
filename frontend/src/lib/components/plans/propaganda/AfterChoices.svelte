<!-- Propaganda/AfterChoices.svelte
  Resolve, once the choices are committed: what was picked, then what is still owed — the
  artifact a made plan requires, the peers to give up and the assets to break that a mar
  picked — and the preparer's Complete.

  The player acting on a pick works the live form; every other player sees the same
  pickers greyed out and inert. Both are built from the preparer's public retinue.
-->
<script lang="ts">
	import { completePlan, forfeitSpreadPropagandaStep, type Plan } from '$lib/api';
	import ChoicesApplied from '../ChoicesApplied.svelte';
	import type { PlanContext } from '../types';
	import { SP_ALL_OPTIONS, type PropagandaScene } from './shared';
	import CreateArtifact from './CreateArtifact.svelte';
	import GivePeer from './GivePeer.svelte';
	import BreakSelf from './BreakSelf.svelte';

	let { ctx, plan, scene, error = $bindable('') }: {
		ctx: PlanContext;
		plan: Plan;
		scene: PropagandaScene;
		/** The panel's error line (ResolvingCard draws it). */
		error?: string;
	} = $props();

	const onPlansChanged = $derived(ctx.onPlansChanged);

	let resBusy = $state(false);
	async function onComplete(p: Plan) {
		if (resBusy) return;
		resBusy = true; error = '';
		try {
			await completePlan(p.id);
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not complete plan.';
		} finally { resBusy = false; }
	}

	// Discharge a depletable step that has picks owed but no live target — no peer
	// left to give, nothing left to break. The server re-checks that no target
	// exists, so this only resolves a genuine dead end. Without it the row wedges:
	// completion is gated on every committed pick being performed or forfeited.
	// One busy flag, here, covers both steps' skip buttons.
	let forfeitBusy = $state(false);
	async function forfeitStep(step: 'give_peer' | 'break_self') {
		if (forfeitBusy) return;
		forfeitBusy = true; error = '';
		try {
			await forfeitSpreadPropagandaStep(plan.id, step);
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not skip step.';
		} finally { forfeitBusy = false; }
	}
</script>

<div class="complete-section">
	<ChoicesApplied choices={scene.existingChoices} options={SP_ALL_OPTIONS} />

	{#if scene.needsArtifactCreation}
		<CreateArtifact {ctx} {plan} {scene} bind:error />
	{/if}

	<!-- The picks still owed. -->
	{#if scene.marEffectsPending}
		<fieldset class="resolve-mirror-wrap" class:resolve-mirror={!scene.amChoiceActor} disabled={!scene.amChoiceActor}>
			{#if scene.needsGivePeer}
				<GivePeer {ctx} {plan} {scene} forfeit={forfeitStep} {forfeitBusy} bind:error />
			{/if}

			{#if scene.needsBreakSelf}
				<BreakSelf {ctx} {plan} {scene} forfeit={forfeitStep} {forfeitBusy} bind:error />
			{/if}
		</fieldset>
	{/if}

	{#if scene.isPreparer && !scene.preparerActionPending}
		<p class="complete-note">
			Write any follow-scene narration in the chat, then complete the plan.
		</p>
		<button class="action-btn primary" onclick={() => onComplete(plan)} disabled={resBusy}>
			{resBusy ? '…' : 'Complete plan'}
		</button>
	{/if}
</div>
