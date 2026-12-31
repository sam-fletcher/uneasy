<!--
  RecordField.svelte — a writing field with the "Laws, rumors and tones" link under it
  (<RecordLink>; DECISIONS "Laws, rumors and tones while writing", owner, 2026-12-12).

      <RecordField><label class="form-label">…<textarea/></label></RecordField>
      <RecordField left>
          <textarea/>
          {#snippet hint()}<span class="hint">Adds 1 marginalia to …</span>{/snippet}
      </RecordField>

  The field goes inside and the link goes OUTSIDE any <label>: inside one, the link's words
  would be part of the field's name, and a press on it would focus the box.

  WHICH SIDE (ruled). At the right, sharing the hint's line when the field has a hint. `left`
  when, at the right, it would sit beside or directly above another control (a reroll button,
  a right-hand Next or Save), or directly above another line of small text; the hint then takes
  the right. Where a control runs the whole width below, neither side is clear of it, and it
  stays right.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import RecordLink from './RecordLink.svelte';

	interface Props {
		children: Snippet;
		left?: boolean;
		/** The field's own small line, which the link shares. */
		hint?: Snippet;
	}

	const { children, left = false, hint }: Props = $props();
</script>

<div class="record-field">
	{@render children()}
	<div class={['record-line', { left }]}>
		{#if left}<RecordLink />{/if}
		{#if hint}<div class="record-hint">{@render hint()}</div>{/if}
		{#if !left}<RecordLink />{/if}
	</div>
</div>

<style>
	.record-field {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		min-width: 0;
	}
	/* Only as tall as its words. The hint's words and the link's share a baseline. */
	.record-line {
		display: flex;
		align-items: baseline;
		justify-content: flex-end;
		gap: var(--space-3);
		font-size: var(--text-label);
		line-height: 1.35;
	}
	.record-line.left {
		justify-content: flex-start;
	}
	.record-hint {
		flex: 1;
		min-width: 0;
		text-wrap: balance;
	}
	.left .record-hint {
		text-align: right;
	}
</style>
