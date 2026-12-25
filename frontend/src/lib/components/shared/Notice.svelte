<!--
  Notice.svelte — a notice: a mark and coloured text. No box, no tint.

  A notice lives INSIDE a step ("Lady Merrow will be leveraged", "Nothing can
  be spent yet"), so it is a group within the step, not a thing to touch, and
  gets no border or fill. It reads like a log line: the mark first, then the
  words, both in the colour of what the notice is about:

      warning  careful (orange)             a cost, a risk, a thing to know
      danger   something is lost (red)      an error, at-risk, a loss
      success  it worked (green)
      info     information, or a gain (blue)

  The words always say it too; colour is never the only signal.

  The update banner is the one place that keeps a tinted background, because
  it is app chrome rather than game content. It is not this component.

  Marks: each tone has a default drawing, and they all live in ToneMark.svelte
  (so the player row's warning mark and a selected card's tick borrow the same
  drawings). All four are signed off (DECISIONS "Screen anatomy" > "Marks"):
  danger is an octagon, the stop shape, and info a circled "i". A notice about
  something that has a mark of its own wears that one instead, passed as `mark`:
  a <LogMark> of the family the notice is about.

  Set `live` for a notice that appears after an action, so a screen reader
  announces it. Errors that do so belong in <ErrorText>, which carries
  role="alert".
-->
<script lang="ts">
	import './markRow.css';
	import type { Snippet } from 'svelte';
	import ToneMark from './ToneMark.svelte';

	interface Props {
		tone?: 'warning' | 'danger' | 'success' | 'info';
		/** Replaces the tone's default mark. The caller sizes nothing: it fills 16px. */
		mark?: Snippet;
		/** Announce when it appears (role="status"). */
		live?: boolean;
		children: Snippet;
	}

	const { tone = 'warning', mark, live = false, children }: Props = $props();
</script>

<p class="notice mark-row" data-tone={tone} role={live ? 'status' : undefined}>
	<span class="notice-mark mark-box" aria-hidden="true">
		{#if mark}
			{@render mark()}
		{:else}
			<ToneMark {tone} />
		{/if}
	</span>
	<span class="notice-text mark-words">{@render children()}</span>
</p>

<style>
	/* The row and the mark's box are laid out in markRow.css. */
	.notice {
		margin: 0;
		font-size: var(--text-small);
		line-height: 1.4;
	}
	.notice-mark :global(svg) {
		display: block;
		width: 16px;
		height: 16px;
	}
	.notice[data-tone='warning'] {
		color: var(--color-warning);
	}
	.notice[data-tone='danger'] {
		color: var(--color-danger);
	}
	.notice[data-tone='success'] {
		color: var(--color-success);
	}
	.notice[data-tone='info'] {
		color: var(--color-highlight);
	}
</style>
