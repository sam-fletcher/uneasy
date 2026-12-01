<!-- Introductions/FatesMirror.svelte
  Mar, for everyone not settling the newcomers: the four fates, greyed out and inert,
  with the ones already handed out struck through. Nothing is shown picked: the actor's
  choice is local until it is submitted, and what they would then write (who joins, who
  describes, the journey) is text, not a pick.
-->
<script lang="ts">
	import AssetName from '$lib/components/shared/AssetName.svelte';
	import Chip from '$lib/components/shared/Chip.svelte';
	import { MI_MAR_OPTIONS, type IntroductionsScene } from './shared';

	let { scene }: { scene: IntroductionsScene } = $props();

	// The peer being settled: the first without a fate.
	const d = $derived(scene.unresolvedDrafts[0]);
</script>

<fieldset class="resolve-mirror-wrap resolve-mirror" disabled>
	<div class="plan-form">
		<p class="ft-prompt">
			Resolving <AssetName name={d.name} />
			({scene.unresolvedDrafts.length} remaining):
		</p>
		<div class="chip-row">
			{#each MI_MAR_OPTIONS as opt (opt.key)}
				{@const used = scene.usedOutcomes.has(opt.key)}
				<Chip aria-disabled={used ? true : undefined}
				><span class:struck={used}>{opt.label}</span></Chip>
			{/each}
		</div>
	</div>
</fieldset>

<style>
	/* An outcome already handed out is struck through as well as faint, so it
	   reads as taken without colour. */
	.struck { text-decoration: line-through; }
</style>
