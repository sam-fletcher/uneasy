<!--
  PlanPeekLink.svelte — a plan's name in Help's Plans tab, which opens the card of that plan's
  summary (PlanCard; DECISIONS "Screen anatomy" > "Plan summaries", 2026-12-15). It wears the
  dotted underline and states a pressable asset name does (inlineText.css).

  The tap box is the whole grid cell, drawn by `::after` against the nearest positioned box (the
  cell), and it takes in half of each gap around it (the grid's, in HelpContent: 12px between rows,
  8px between columns), so no two names' boxes overlap. The cell is only as tall as its words (no
  48px floor, the owner's ruling), and its half gaps bring a one-line row's box past 44px.

  With no layer to draw a card in (a component rendered alone) it is the plain name.
-->
<script lang="ts">
	import '#lib/components/shared/inlineText.css';
	import type { PlanType } from '#lib/api/index.js';
	import { PLAN_SHORT } from '#lib/components/plans/shared.js';
	import { usePeekAnchor } from '#lib/peek/peekAnchor.svelte.js';

	const { planType }: { planType: PlanType } = $props();

	const uid = $props.id();
	const link = usePeekAnchor(() => ({ kind: 'plan', planType }), `${uid}-peek`);
</script>

{#if link.drawn}<span bind:this={link.el} class={['plan-link', { open: link.expanded }]} data-plan-peek {...link.attrs}>
		{PLAN_SHORT[planType]}
	</span>{:else}{PLAN_SHORT[planType]}{/if}

<style>
	/* One box, not an inline run: most names take two lines in their column, and the raised
	   fill of an open name, drawn per line, would lay the second line's over the first line's
	   underline. */
	.plan-link {
		display: inline-block;
	}
	.plan-link::after {
		content: '';
		position: absolute;
		top: calc(-0.5 * var(--space-3));
		/* And the cell's 1px rule, which is outside the box this is measured from. */
		bottom: calc(-0.5 * var(--space-3) - 1px);
		left: calc(-1 * var(--space-1));
		right: calc(-1 * var(--space-1));
	}
</style>
