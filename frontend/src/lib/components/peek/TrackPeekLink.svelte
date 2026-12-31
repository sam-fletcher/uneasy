<!--
  TrackPeekLink.svelte — a track's name at the head of its column on the Rankings sheet, which
  opens the card of that track's plans (TrackCard; owner, 2026-12-14). It is the board's column
  label, pressable: the same dotted underline and states as a pressable asset name
  (inlineText.css), in the label's capitals. Deep gold, the colour of a heading's words
  (docs/style/colour.md; the plan sheet's track names are deep gold too), where the plain label is
  faint: faint dots under faint capitals were hard to see (owner, 2026-12-14). A "?" was weighed
  first and doesn't fit: at 360px KNOWLEDGE leaves about 9px of its 99px column, and the "?" needs
  20.

  The words are only as tall as the label, so the tap box is drawn by `::after` against the
  column's head (the nearest positioned box): the column's whole width, and the full 44px tall. It
  can't grow up past the blank space over the board (the Now/After chips are just above), so it
  hangs 32px up from the head's bottom and 12px down over the top of the rank-1 row, whose pieces
  are not controls. It is stacked above that row, so a tap there reaches the heading. It covers no
  other control and grows nothing.

  With no layer to draw a card in (a component test, a board with no sheet) it is the plain label.
-->
<script lang="ts">
	import '#lib/components/shared/inlineText.css';
	import type { RankingCategory } from '#lib/api/index.js';
	import { usePeekAnchor } from '#lib/peek/peekAnchor.svelte.js';

	const { track, label }: { track: RankingCategory; label: string } = $props();

	const uid = $props.id();
	const link = usePeekAnchor(() => ({ kind: 'track', track }), `${uid}-peek`);
</script>

{#if link.drawn}
	<span
		bind:this={link.el}
		class={['track-link', { open: link.expanded }]}
		data-track-peek
		aria-label="{label} plans"
		{...link.attrs}
	>
		{label}
	</span>
{:else}
	{label}
{/if}

<style>
	.track-link {
		color: var(--color-text-gold);
	}
	.track-link::after {
		content: '';
		position: absolute;
		z-index: 1;
		right: 0;
		bottom: calc(-1 * var(--space-3));
		left: 0;
		height: var(--size-tap);
	}
</style>
