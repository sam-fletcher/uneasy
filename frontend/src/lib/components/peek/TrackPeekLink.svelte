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
	import {
		closePeek,
		nameClick,
		nameKeyDown,
		nameMouseDown,
		openedPeek,
		togglePeek,
		useAssetPeekLayer,
	} from '#lib/assetPeek.svelte.js';

	const { track, label }: { track: RankingCategory; label: string } = $props();

	const layer = useAssetPeekLayer();

	const uid = $props.id();
	const peekID = `${uid}-peek`;
	let el = $state<HTMLElement>();
	const expanded = $derived(el != null && openedPeek()?.anchor === el);

	function press(keyboard: boolean) {
		if (!el || layer == null) return;
		togglePeek({ kind: 'track', track, layer, anchor: el, id: peekID, keyboard });
	}

	// The board goes (its sheet closes) with the card open.
	$effect(() => {
		const node = el;
		if (!node) return;
		return () => {
			if (openedPeek()?.anchor === node) closePeek();
		};
	});
</script>

{#if layer != null}
	<span
		bind:this={el}
		class="track-link"
		class:open={expanded}
		role="button"
		tabindex="0"
		data-track-peek
		aria-expanded={expanded}
		aria-controls={expanded ? peekID : undefined}
		aria-label="{label} plans"
		onclick={(e) => nameClick(e, press)}
		onkeydown={(e) => nameKeyDown(e, press)}
		onmousedown={nameMouseDown}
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
