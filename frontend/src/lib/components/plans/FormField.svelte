<!-- FormField.svelte
  Standard label-over-content wrapper for plan forms. Replaces the
  inline pattern:

      <div class="form-label">
          <span class="form-label-text">My Label:</span>
          …chips, cards, etc.
      </div>

  Use this whenever the labelled content is more than a single native
  input (chip rows, AssetCardSelectable lists, multi-field clusters).
  For plain `<input>` / `<textarea>` fields where the native
  `<label>`-wraps-the-input pattern carries useful screen-reader
  association, keep the explicit `<label class="form-label">` pattern.

  A label is a label, not a heading, and carries no trailing punctuation: it names
  what the field takes ("Rows until you meet again, or 0 to part ways") and never
  repeats the sentence above it (Round 6, "Inside a step"). FormField used to append
  a colon; it prints the label as written.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';

	interface Props {
		/** A string, or a snippet for a label that names a player or an asset. */
		label: string | Snippet;
		/** Keep the label for screen readers only, when the text above already says it. */
		labelHidden?: boolean;
		children: Snippet;
	}
	let { label, labelHidden = false, children }: Props = $props();

</script>

<style>
	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
	}
</style>

<div class="form-label">
	<span class={['form-label-text', labelHidden && 'sr-only']}>{#if typeof label === 'string'}{label}{:else}{@render label()}{/if}</span>
	{@render children()}
</div>
