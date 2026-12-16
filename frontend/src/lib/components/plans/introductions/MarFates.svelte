<!-- Introductions/MarFates.svelte
  Mar, in order (owner, 2026-12-02; RULINGS "Make Introductions"): first the preparer (or
  their stand-in) settles every newcomer's fate, one at a time; only then do the players who
  owe a marginalia write it (the receiving player of an "another retinue" peer, the author of
  a "not who you thought" one). One step is open at a time, and the server refuses the
  writing until every fate is settled, so this draws one or the other, never both. Each fate
  is logged as it is settled, so there is no recap of them here.
-->
<script lang="ts">
	import type { Plan } from '#lib/api/index.js';
	import type { PlanContext } from '../types';
	import type { IntroductionsScene } from './shared';
	import AuthorMarginalia from './AuthorMarginalia.svelte';
	import ResolvePeer from './ResolvePeer.svelte';

	let {
		ctx,
		plan,
		scene,
		error = $bindable(''),
	}: {
		ctx: PlanContext;
		plan: Plan;
		scene: IntroductionsScene;
		/** The panel's error line (ResolvingCard draws it). */
		error?: string;
	} = $props();
</script>

{#if scene.unresolvedDrafts.length > 0}
	{#if scene.isActor}
		<ResolvePeer {ctx} {plan} {scene} bind:error />
	{/if}
{:else}
	{#each scene.myAuthorDrafts as d (d.id)}
		<AuthorMarginalia {ctx} {plan} {scene} draft={d} bind:error />
	{/each}
{/if}
