<!-- PlanSummaryLines.svelte
  The lines of one plan's summary: "Involves", "Delay", then what can come of it. Drawn in two
  places, the preparation page's "About this plan" row and the card a plan's name opens in Help, so
  that both say the same thing the same way. The words are lib/plans/planSummaries.ts; the number of rows
  in the delay is PLAN_DELAY.

  A label column as wide as its longest label, and the text beside it: the lines scan down, and a
  long one wraps under itself and not under its label.
-->
<script lang="ts">
	import '#lib/components/shared/statusText.css';
	import type { PlanType } from '#lib/api/index.js';
	import { PLAN_DELAY } from '#lib/components/plans/shared.js';
	import { PLAN_SUMMARIES, PLAN_SUMMARY_LABELS as L } from '#lib/plans/planSummaries.js';

	const { planType }: { planType: PlanType } = $props();

	const summary = $derived(PLAN_SUMMARIES[planType]);
	/** The rows it takes, or words for the three plans with no fixed number. */
	const delay = $derived.by(() => {
		const rows = PLAN_DELAY[planType];
		if (rows >= 0) return `${rows} ${L.delayRows}`;
		return planType === 'make_demands' ? L.delayBeforeTarget : L.delayByVote;
	});
	const lines = $derived([
		{ label: L.involves, text: summary.involves },
		{ label: L.delay, text: delay },
		...summary.outcomes,
	]);
</script>

<dl class="summary-lines">
	{#each lines as line (line.label)}
		<dt class="status-word">{line.label}</dt>
		<dd>{line.text}</dd>
	{/each}
</dl>

<style>
	.summary-lines {
		display: grid;
		grid-template-columns: max-content minmax(0, 1fr);
		gap: var(--space-2) var(--space-3);
		margin: 0;
		font-size: var(--text-small);
		line-height: 1.45;
	}
	/* The label sits on its text's first line: the text's line box, so their baselines agree. */
	dt {
		line-height: calc(var(--text-small) * 1.45);
	}
	dd {
		margin: 0;
		color: var(--color-text);
	}
</style>
