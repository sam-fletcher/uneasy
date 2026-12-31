<!-- Histories/ResolvedSoFar.svelte
  Committed state (Tier-1, ADR-006): what each make step actually did — the artifact
  broken or invoked, and the chronicler's own words — at full opacity for every viewer,
  outside the greyed picker.
-->
<script lang="ts">
	import Quote from '#lib/components/shared/Quote.svelte';
	import AssetName from '#lib/components/shared/AssetName.svelte';
	import { optionLabel, stepVerb, type ChronicleScene } from './shared';

	let { scene }: { scene: ChronicleScene } = $props();
</script>

<div class="resolved-so-far">
	<p class="resolved-so-far-label">Resolved so far:</p>
	<ul class="resolved-so-far-list">
		<!-- Keyed by position: an append-only log of steps, which have no id. -->
		{#each scene.steps as s, i (i)}
			{const verb = $derived(stepVerb(s.option))}
			<li>
				{#if verb}
					{verb} <AssetName name={scene.stepAssetName(s.asset_id)} id={s.asset_id} />
				{:else}
					{optionLabel(s.option)}
				{/if}
				{#if s.narration}
					<span class="resolved-note"> — <Quote text={s.narration} /></span>
				{/if}
			</li>
		{/each}
	</ul>
</div>
