<!--
  HelpMark.svelte — a small "?" beside an idea, which opens Help at the tab that
  explains it (the "Concepts where they're met" board, docs/style/components/recipes.md "Help
  marks"). The words stay in one place, Help; each tap shows where that place is.

  It is the house HelpGlyph (16px, deep gold, drawn in HelpGlyph's own colour
  from `currentColor`) in a tap box that fills the space between its neighbours:
  44px wide at least, never under 24px tall, covering no other control, with the
  glyph centred in it. Where a row has room the box is the full 44×44; where the
  mark sits between two controls (the form's label, an open card's MARGINALIA
  heading) it is as tall as the gap lets it be, 28 and 24, and 56 wide. The box hangs out of the row without growing it: the
  slot is as tall as the row and the button is centred on it, so putting a mark
  in a row never moves the row's neighbours.

  The slot starts after the words and pulls itself left so the glyph, not the
  box, sits one gap after them. It is a flex child (callers are rows).

  `topic` names what the mark explains, for screen readers: "Help: the tracks".
  The request carries the sheet's column (#lib/sheetHost), so Help opens over the
  column of the sheet this mark is in, and over a screen-wide sheet's whole screen.
-->
<script module lang="ts">
	/** The smallest tap box a mark may have, px: the project's 44px tap width, and 24px of height
	 *  (a mark hangs out of a short row, so its height can be less than a full tap). */
	export const MARK_MIN_WIDTH = 44;
	export const MARK_MIN_HEIGHT = 24;
	/** The glyph's edge, px: the house 16px mark. */
	const GLYPH = 16;
</script>

<script lang="ts">
	import HelpGlyph from './HelpGlyph.svelte';
	import { openHelp, type HelpTab } from '#lib/helpPanel.svelte.js';
	import { useSheetHost } from '#lib/sheetHost.js';

	let {
		tab,
		topic,
		width = 44,
		height = 44,
	}: {
		/** The Help tab that explains it. */
		tab: HelpTab;
		/** What it explains, as the aria-label's second half. */
		topic: string;
		/** The tap box, px. At least 44 × 24. */
		width?: number;
		height?: number;
	} = $props();

	const host = useSheetHost();

	// The floor is structural: a caller can ask for a bigger box, never a smaller one than a thumb needs.
	const boxW = $derived(Math.max(MARK_MIN_WIDTH, width));
	const boxH = $derived(Math.max(MARK_MIN_HEIGHT, height));
</script>

<span class="help-mark-slot" style:--mark-w="{boxW}px" style:--mark-h="{boxH}px" style:--mark-glyph="{GLYPH}px">
	<!-- data-reads: it only reads, so a watcher's copy of this row (copyGuard) lets it open Help. -->
	<button type="button" class="help-mark" data-reads aria-label="Help: {topic}" onclick={() => openHelp(tab, host)}>
		<HelpGlyph size={GLYPH} />
	</button>
</span>

<style>
	.help-mark-slot {
		position: relative;
		flex: none;
		align-self: stretch;
		width: var(--mark-w);
		/* The glyph (16px) lands one gap after the words, not the box's edge. */
		margin-inline-start: calc((var(--mark-glyph) - var(--mark-w)) / 2 + var(--space-1));
	}
	.help-mark {
		position: absolute;
		top: 50%;
		left: 0;
		transform: translateY(-50%);
		box-sizing: border-box;
		width: var(--mark-w);
		height: var(--mark-h);
		display: inline-flex;
		align-items: center;
		justify-content: center;
		padding: 0;
		color: var(--color-text-gold);
		background: none;
		border: none;
		border-radius: var(--radius-control);
		cursor: pointer;
	}
	.help-mark:hover {
		color: var(--color-accent-hover);
	}
	.help-mark:focus-visible {
		outline: 2px solid var(--color-you);
		outline-offset: -2px;
	}
</style>
