<!-- Introductions/MarFates.svelte
  Mar: each peer's fate, settled one at a time. The recap of the fates already handed out,
  then — for whoever owes them — the marginalia for a peer the plan has sent their way, the
  actor's form for the next peer (everyone else sees its four fates, greyed), and, when
  every newcomer is settled, the line saying what the plan waits on.
-->
<script lang="ts">
	import type { Plan } from '$lib/api';
	import type { PlanContext } from '../types';
	import { marOutcomeLabel, type IntroductionsScene } from './shared';
	import AuthorMarginalia from './AuthorMarginalia.svelte';
	import ResolvePeer from './ResolvePeer.svelte';
	import FatesMirror from './FatesMirror.svelte';

	let { ctx, plan, scene, error = $bindable('') }: {
		ctx: PlanContext;
		plan: Plan;
		scene: IntroductionsScene;
		/** The panel's error line (ResolvingCard draws it). */
		error?: string;
	} = $props();
</script>

<div class="mi-mar">
	{#if scene.settledDrafts.length > 0}
		<div class="recap">
			{#each scene.settledDrafts as d (d.id)}
				<p class="choices-applied">{d.name} — {marOutcomeLabel(scene.outcomeFor(d.id)!)}</p>
			{/each}
		</div>
	{/if}

	<AuthorMarginalia {ctx} {plan} {scene} bind:error />

	{#if scene.isActor && scene.unresolvedDrafts.length > 0}
		<ResolvePeer {ctx} {plan} {scene} bind:error />
	{/if}

	<!-- Everyone not settling the newcomers sees the four fates, greyed out and inert,
	     with the ones already handed out struck through. -->
	{#if !scene.isActor && scene.unresolvedDrafts.length > 0}
		<FatesMirror {scene} />
	{/if}

	{#if scene.isActor && scene.unresolvedDrafts.length === 0 && !scene.allPeersDone}
		<p class="ft-prompt muted">
			Every newcomer is settled. The plan resolves as soon as the others have
			written the marginalia they owe.
		</p>
	{/if}
</div>

<style>
	/* The mar's fates are one step: a column of groups with the step's gap between them. */
	.mi-mar {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}

	/* One list, one block: the settled peers' lines sit close together, a full step
	   gap above the form for the next peer. */
	.recap {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
	}
</style>
