<!-- Histories/InvokedArtifacts.svelte
  The artifacts invoked, as context once the dice are cast.
-->
<script lang="ts">
	import PlayerName from '$lib/components/shared/PlayerName.svelte';
	import type { PlanContext } from '../types';
	import type { ChronicleScene } from './shared';

	let { ctx, scene }: { ctx: PlanContext; scene: ChronicleScene } = $props();

	const players = $derived(ctx.players);
</script>

<div class="choices-section">
	<p class="choices-header">Invoked artifacts</p>
	<ul class="plan-notes chp-list">
		{#each scene.invokedArtifacts as a}
			<li>{a.name} <span class="muted">(<PlayerName {players} id={a.owner_id} />)</span></li>
		{/each}
	</ul>
</div>

<style>
	/* A list of invoked artifacts: the indent a list needs, and no margin, as the plan's
	   other lists have. */
	.plan-notes.chp-list { margin: 0; padding-left: var(--space-4); }
</style>
