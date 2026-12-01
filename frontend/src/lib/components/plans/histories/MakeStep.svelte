<!-- Histories/MakeStep.svelte
  The make: the options are picked one at a time (PickMake), what has been chosen and what
  each step did stay on show for every viewer, and when every choice is made the actor
  wraps the scene. The scene itself is played out in the chat.
-->
<script lang="ts">
	import PlayerName from '$lib/components/shared/PlayerName.svelte';
	import { completePlan, type Plan } from '$lib/api';
	import ChoicesApplied from '../ChoicesApplied.svelte';
	import EndsNote from '../shared/EndsNote.svelte';
	import { resolutionActorID } from '../shared';
	import type { PlanContext } from '../types';
	import { OPTIONS, type ChronicleScene } from './shared';
	import PickMake from './PickMake.svelte';
	import ResolvedSoFar from './ResolvedSoFar.svelte';

	let { ctx, plan, scene, error = $bindable('') }: {
		ctx: PlanContext;
		plan: Plan;
		scene: ChronicleScene;
		/** The panel's error line (ResolvingCard draws it). */
		error?: string;
	} = $props();

	const players = $derived(ctx.players);
	const plans = $derived(ctx.plans);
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
</script>

<div class="choices-section">
	<p class="choices-header">
		<span class="outcome-make">Make</span> options
	</p>

	{#if scene.makeRemaining > 0}
		<PickMake {ctx} {plan} {scene} bind:error />
	{/if}

	{#if scene.makeStarted}
		<ChoicesApplied choices={scene.makeChoices} options={OPTIONS} />
	{/if}

	<!-- Committed state (Tier-1, ADR-006): what each step actually did,
	     at full opacity for every viewer, outside the greyed picker. -->
	{#if scene.steps.length > 0}
		<ResolvedSoFar {scene} />
	{/if}

	{#if scene.makeRemaining === 0 && scene.makeStarted}
		{#if scene.amChoiceActor}
			<p class="complete-note">
				All choices made. The scene stays open — play it out in the chat, and when
				it has found its ending, wrap it.
			</p>
			<button class="action-btn primary"
				onclick={() => onComplete(plan)} disabled={resBusy}>
				{resBusy ? '…' : 'Wrap the scene'}
			</button>
			<EndsNote text="This ends Chronicle Histories: the plan resolves when you wrap the scene." />
		{:else}
			<p class="ft-prompt muted">
				All choices are made. The scene stays open until
				<PlayerName {players} id={resolutionActorID(plan, plans)} /> wraps it.
			</p>
		{/if}
	{/if}
</div>
