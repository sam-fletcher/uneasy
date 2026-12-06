<!-- shared/WeightMeter.svelte
  A prologue card's value as a 1–4 "weight", drawn as the house segmented meter
  (adr/PROLOGUE_UX_ROUND2_PLAN.md, decision 2 — the `.seg` idiom from
  the old plans/shared/DifficultyMeter, shrunk to an ornament). Never stars; stars
  aren't in this app's visual language.

  Shared because Round 2 gives it two homes with the same object in each: the
  tile expansion's card rows (Session 2) and, once suits left the ranking too,
  every per-player card mark on the TrackBoard (Session 3a). A copy in each
  would let the two drift, and they are the *same* number — the one card
  property with no other expression on screen now that the suit is gone.

  Takes the raw card value rather than a pre-computed weight so `cardWeight`
  stays the single mapping: a caller that did its own arithmetic could disagree
  with the tie-break the number exists to explain (see choosing.ts).

  The height is a custom property, so a caller in a tight column can shrink the
  meter without forking it — `.mark :global(.weight) { --weight-seg-h: 7px; }`.

  Drawn as bare bars (the Round 8 boards): lit ones in deep gold, the rest dim.
-->
<script lang="ts">
	import { cardWeight, MAX_CARD_WEIGHT } from '#lib/prologue/choosing.js';

	let {
		/** The card's face value as the API spells it ("J", "Q", "K", "A"). */
		value,
		/** Whether the meter narrates itself. False when the caller's own
		 *  wrapper already carries a label that includes the weight — a mark
		 *  reading "wild, wasted" then "weight 3 of 4" is two objects to a
		 *  screen reader and one on the page. */
		describe = true,
		/** Tighter segments for the TrackBoard's ~78px columns. */
		compact = false,
	}: { value: string; describe?: boolean; compact?: boolean } = $props();

	const weight = $derived(cardWeight(value));
	const SEGMENTS = Array.from({ length: MAX_CARD_WEIGHT }, (_, i) => i + 1);
</script>

<span
	class="weight"
	class:compact
	role={describe ? 'img' : undefined}
	aria-label={describe ? `weight ${weight} of ${MAX_CARD_WEIGHT}` : undefined}
	aria-hidden={describe ? undefined : 'true'}
>
	{#each SEGMENTS as s (s)}
		<span class="seg" class:on={s <= weight}></span>
	{/each}
</span>

<style>
	.weight {
		display: inline-flex;
		align-items: center;
		flex: none;
	}
	/* Bare bars: a lit bar is the weight, a dim one is room left. A bar is 3px
	   wide with 1px of clear border either side, so neighbours sit 2px apart
	   without a literal gap (the scale tokens have no 2px). */
	.seg {
		box-sizing: border-box;
		width: 5px;
		height: var(--weight-seg-h, 9px);
		border: 0 solid transparent;
		border-inline-width: 1px;
		background-clip: padding-box;
		border-radius: calc(var(--radius-piece) / 4);
		background-color: var(--color-border);
	}
	/* The lit colour is a custom property because the TrackBoard draws two kinds
	   of card side by side and has to say which kind wins a tie, and that is a
	   property of the caller's context, not of the weight. Deep gold by default:
	   the weight is a fact about the game's own pieces. */
	.seg.on {
		background-color: var(--weight-seg-on, var(--color-accent));
	}
	/* The TrackBoard draws one of these per card held, three columns wide, in a
	   phase column that is a phone at every viewport, so the bars are a little
	   shorter there. */
	.compact .seg {
		height: 7px;
	}
</style>
