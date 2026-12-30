<!--
  DemandHandButton.svelte — the red hand that opens the demand's card (owner, 2026-12-19, docs/
  decisions/screen-anatomy/a-demand-on-someone-elses-plan.md, "A red hand button sits beside…" and
  "Every hand opens the same card"). One button, drawn two ways:

  `option`  beside a pick that gives the preparer an asset the keeper now receives (DemandHand.svelte
            decides which). A 44px square of tap box, the hand 18px in it, hanging out of a shorter row
            without growing it, beside the pick and never inside it: a control inside a button is not reliably reachable by a screen reader.
  `inline`  the who-line's hand, leading the red "demanded from" words. The glyph is 14px, in the
            text; the tap box is a `::after` at least 44 wide and 24 tall, from the glyph's left edge across the red words and down from its top, so
            the line never grows and the box covers no control (the HelpMark rule).

  It only reads, so `data-reads` keeps it live in a watcher's copy (copyGuard), as a "?" is. It opens
  the card for the demand on plan `planID` (PeekLayer reads it live), and sends no request. The
  accessible name is "About <demander>'s demand": the Make Demands winner, not the keeper.
-->
<script lang="ts">
	import DemandHandMark from './DemandHandMark.svelte';
	import { usePeekAnchor } from '#lib/peek/peekAnchor.svelte.js';

	let {
		planID,
		handPlanID,
		demander,
		variant = 'option',
	}: {
		/** The plan the demand is on: the card reads its draws. */
		planID: number;
		/** The plan the hand is on, when it may not be that one; null for a step of no plan (demandLineFacts). */
		handPlanID?: number | null;
		/** The Make Demands winner's name, for the accessible name. */
		demander: string;
		variant?: 'option' | 'inline';
	} = $props();

	const uid = $props.id();
	const link = usePeekAnchor(() => ({ kind: 'demand', planID, handPlanID }), `${uid}-peek`);
	// A real <button> already has the role and the tab stop.
	const attrs = $derived.by(() => {
		const { role: _role, tabindex: _tabindex, ...rest } = link.attrs;
		return rest;
	});
</script>

<button
	bind:this={link.el}
	type="button"
	class="demand-hand-button {variant}"
	class:lifted={link.expanded}
	data-reads
	data-demand-peek
	aria-label="About {demander}'s demand"
	{...attrs}
>
	<DemandHandMark size={variant === 'inline' ? 14 : 18} />
</button>

<style>
	.demand-hand-button {
		position: relative;
		flex: none;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		padding: 0;
		color: var(--color-danger);
		background: none;
		border: none;
		cursor: pointer;
	}
	.demand-hand-button:focus-visible {
		outline: 2px solid var(--color-you);
		outline-offset: -2px;
	}
	/* In DemandHand's slot, which is only as tall as the row. */
	.option {
		position: absolute;
		top: 50%;
		left: 0;
		transform: translateY(-50%);
		box-sizing: border-box;
		width: var(--size-tap);
		height: var(--size-tap);
		border-radius: var(--radius-control);
	}
	/* While its card is open it lifts onto the raised surface, as an open name does. */
	.option.lifted {
		background: var(--color-surface-2);
	}
	/* The who-line's hand is a glyph in the text. Its tap box hangs out of the line without growing it. */
	.inline {
		vertical-align: -2px;
		/* In a watcher's copy the step's label below is a faded box, which paints over this box's overhang
		   and takes its taps; lifted, the hand keeps its whole box. */
		z-index: 1;
	}
	.inline::after {
		content: '';
		position: absolute;
		/* From the glyph's top and down, and from its left edge to the right over the red words (which press
		   nothing), not centred on it: a hand that leads a wrapped line sits at the screen's edge, and a box
		   centred on it would hang off the screen. Nor does it reach up: the finished line above the who-line is a
		   44px control, and a box that reached up into it would take its taps. What it covers below is
		   the step's label, which presses nothing. */
		top: 0;
		left: 0;
		width: var(--size-tap);
		height: 24px;
	}
</style>
