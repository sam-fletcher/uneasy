<!--
  PlanCard.svelte — the card a plan's name in Help opens (DECISIONS "Screen anatomy" > "Plan
  summaries", 2026-12-15): the plan's summary, all of it, with nothing to open or switch.

      SPREAD RUMORS
      ─────────────────────────────────────
      Whisper in ears around court…
      INVOLVES  One asset, anyone's
      DELAY     4 rows
      MAKE      Break or leverage it; …
      MAR       The same, …

  The words are lib/plans/planSummaries.ts, which the preparation page reads too. It needs none of the
  table's data, so it works on the landing page. The name stays put when the card is capped to the
  screen and the rest scrolls. Nothing in here opens another peek.
-->
<script lang="ts">
	import './peekCard.css';
	import type { PlanType } from '#lib/api/index.js';
	import { PLAN_SHORT } from '#lib/components/plans/shared.js';
	import PlanSummaryLines from '#lib/components/plans/PlanSummaryLines.svelte';
	import { PLAN_SUMMARIES } from '#lib/plans/planSummaries.js';

	/** `maxHeight`: where PeekLayer caps the card when it fits neither side of its name. */
	const { planType, maxHeight = null }: { planType: PlanType; maxHeight?: number | null } = $props();
</script>

<div class="peek-card" style:max-height={maxHeight == null ? undefined : `${maxHeight}px`}>
	<h3 class="head" data-peek-title>{PLAN_SHORT[planType]}</h3>
	<!-- Keyboard-scrollable only when it has something to scroll to. -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<div class="body" data-peek-body tabindex={maxHeight == null ? undefined : 0}>
		<p>{PLAN_SUMMARIES[planType].fiction}</p>
		<PlanSummaryLines {planType} />
	</div>
</div>

<style>
	/* The record and track cards' heading: the label voice in deep gold over a hairline. */
	.head {
		flex: none;
		margin: 0;
		padding: var(--space-3) var(--space-3) var(--space-2);
		border-bottom: 1px solid var(--color-border);
		color: var(--color-text-gold);
		font-size: var(--text-label);
		font-weight: 400;
		letter-spacing: 0.1em;
		text-transform: uppercase;
	}
	.body {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		min-height: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
		padding: var(--space-3);
	}
	.body:focus-visible {
		outline: 2px solid var(--color-you);
		outline-offset: -2px;
	}
	p {
		margin: 0;
	}
</style>
