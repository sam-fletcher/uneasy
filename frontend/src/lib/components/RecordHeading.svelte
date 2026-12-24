<!--
  RecordHeading.svelte — the heading each tab of the Public Record starts with: "Events", "Laws",
  "Rumors", with the small gold "?" beside it, which opens Help at its Public Record tab. All
  three are the same, so the tabs' lists start at the same height and the heading never jumps as
  you switch (DECISIONS, Screen anatomy, "Laws and rumors explained", 2026-12-15).

  `count` is the list's own total, beside the heading ("Laws 2"): text in the list, never a pill
  on a tab, which Attention rejected. The heading scrolls away with its list.

  44px tall, the "?"'s tap box, whatever is in it. The words are the heading size (18px, weight 400,
  deep gold), as the owner's signed-off drawings have them, like a step's heading in the Play pane;
  the count beside it is the small size in the secondary colour. That is one more 18px heading than
  the style guide's "a screen has one": docs/style/components/public-record-lists.md names these
  three.
-->
<script lang="ts">
	import HelpMark from './HelpMark.svelte';

	let { title, count }: { title: string; count?: number } = $props();
</script>

<div class="record-heading">
	<h3>{title}</h3>
	{#if count != null}<span class="count">{count}</span>{/if}
	<!-- All three open the same tab, because the words are in one place (the ruling). -->
	<HelpMark tab="record" topic="the Public Record" />
</div>

<style>
	.record-heading {
		display: flex;
		align-items: center;
		min-height: var(--size-tap);
	}
	h3 {
		margin: 0;
		font-size: var(--text-heading);
		font-weight: 400;
		line-height: 1.3;
		color: var(--color-text-gold);
	}
	/* The count's own gap, not the row's: the "?" sets how far it stands from the words. */
	.count {
		margin-inline-start: var(--space-2);
		font-size: var(--text-small);
		color: var(--color-text-secondary);
	}
</style>
