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
  what the field takes ("Rows until you meet again") and never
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
		/** The label names a section of the step, not one pick inside it: the gold sub-heading
		 *  (DECISIONS "Inside a step"). */
		section?: boolean;
		children: Snippet;
	}
	let { label, labelHidden = false, section = false, children }: Props = $props();
</script>

<div class="form-label">
	<span class={[section ? 'choices-header' : 'form-label-text', labelHidden && 'sr-only']}>
		{#if typeof label === 'string'}{label}{:else}{@render label()}{/if}
	</span>
	{@render children()}
</div>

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
