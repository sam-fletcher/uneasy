<!-- plans/shared/EndsNote.svelte
  The line under a submit button that ends a plan or a sub-flow, so the player
  who presses it knows it is the last step before the view changes under them
  (principle 3's third limit: a removed click's punctuation is a sentence, not
  another tap). Make Introductions' "The last arrival ends the plan." is the
  pattern. Renders nothing when `show` is false, so a panel can pass the
  condition straight in.

  Write the text as a plain statement of what happens, not a warning:
  "This is the last step: Seek Answers resolves when you submit."

  Most notes name no one and pass `text`. A note that names a player or an asset
  passes its words as children instead, so the names go through <PlayerName> and
  <AssetName> (a component can't go inside a string):

      <EndsNote>This places the addendum. <PlayerName {players} id={…} /> enacts it next.</EndsNote>
-->
<script lang="ts">
	import type { Snippet } from 'svelte';

	let { show = true, text, children }: { show?: boolean; text?: string; children?: Snippet } = $props();
</script>

{#if show && (children || text)}
	<p class="ends-note" role="note">
		{#if children}{@render children()}{:else}{text}{/if}
	</p>
{/if}

<style>
	.ends-note {
		margin: 0;
		font-size: var(--text-small);
		line-height: 1.35;
		color: var(--color-text-secondary);
	}
</style>
