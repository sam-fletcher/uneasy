<!-- Histories/MarStep.svelte
  The mar: every player (the preparer included) picks one option (PickMar); the choices
  submitted so far stay on show for every viewer, and once every player has chosen the
  actor wraps the scene.
-->
<script lang="ts">
	import AssetName from '$lib/components/shared/AssetName.svelte';
	import PlayerName from '$lib/components/shared/PlayerName.svelte';
	import type { Plan } from '$lib/api';
	import CompleteButton from '../shared/CompleteButton.svelte';
	import EndsNote from '../shared/EndsNote.svelte';
	import { resolutionActorID } from '../shared';
	import type { PlanContext } from '../types';
	import { optionLabel, stepVerb, type ChronicleScene } from './shared';
	import PickMar from './PickMar.svelte';

	let { ctx, plan, scene, error = $bindable('') }: {
		ctx: PlanContext;
		plan: Plan;
		scene: ChronicleScene;
		/** The panel's error line (ResolvingCard draws it). */
		error?: string;
	} = $props();

	const players = $derived(ctx.players);
	const plans = $derived(ctx.plans);
	const currentPlayerID = $derived(ctx.currentPlayerID);
</script>

<!-- Every player picks one option during mar ─────────────────── -->
<div class="choices-section">
	<p class="choices-header">
		<span class="outcome-mar">Mar</span> options
	</p>
	<p class="choices-note">
		Each player (including the preparer) chooses one option from the
		make list during the scene.
	</p>

	{#if !scene.myMarSubmitted && currentPlayerID != null}
		<PickMar {ctx} {plan} {scene} bind:error />
	{:else}
		<p class="choices-note muted">Your choice has been submitted.</p>
	{/if}

	<!-- Committed state (Tier-1, ADR-006). Steps carry each choice's target;
	     marEntries is the fallback for plans that resolved before steps
	     were recorded, and still reads as a name + choice list. -->
	<p class="choices-header">Submitted so far</p>
	{#if scene.marEntries.length === 0}
		<p class="choices-note muted">None yet.</p>
	{:else if scene.steps.length > 0}
		<ul class="resolved-so-far-list">
			{#each scene.steps.filter(s => s.player_id != null) as s}
				{@const verb = stepVerb(s.option)}
				<li>
					<PlayerName {players} id={s.player_id!} />:
					{#if verb}
						{verb.toLowerCase()} <AssetName name={scene.stepAssetName(s.asset_id)} />
					{:else}
						{optionLabel(s.option)}
					{/if}
				</li>
			{/each}
		</ul>
	{:else}
		<ul class="plan-notes chp-list">
			{#each scene.marEntries as e}
				<li><PlayerName {players} id={e.playerID} />: {optionLabel(e.choice)}</li>
			{/each}
		</ul>
	{/if}

	{#if scene.amChoiceActor}
		<p class="complete-note chp-after">
			{#if scene.allMarSubmitted}
				Every player has chosen. The scene stays open — play it out in the chat, and
				when it has found its ending, wrap it.
			{:else}
				{#if scene.marRequired > 0}{scene.marEntries.length} of {scene.marRequired} have chosen.{:else}Everyone chooses one option.{/if}
			{/if}
		</p>
		<CompleteButton {ctx} {plan} label="Wrap the scene" disabled={!scene.allMarSubmitted} bind:error />
		<EndsNote text="This ends Chronicle Histories: the plan resolves when you wrap the scene." />
	{:else if scene.allMarSubmitted}
		<p class="ft-prompt muted">
			Every player has chosen. The scene stays open until
			<PlayerName {players} id={resolutionActorID(plan, plans)} /> wraps it.
		</p>
	{/if}
</div>

<style>
	/* A note after a list sits a step lower, so it reads as the list's own line. */
	.complete-note.chp-after { margin-top: var(--space-2); }
</style>
