<!--
  DemandHandMark.svelte — the Make Demands hand (the manicule), in red.

  One mark means a demand everywhere it appears: the finished line the demand leaves on a plan,
  the red words after a name on the who-line, and the Events log's lines. It is drawn in the
  danger red (`--color-danger`), as war's helmet is (BarbuteMark): a demand is the game's other
  take-over of what was someone's own. Red never carries the meaning alone: the mark has words beside it, or is the face of a button named for the demand. On an
  important line in the log the line's other marks turn gold and this one stays red (owner,
  2026-12-19, "red wherever the hand appears").

  The drawing is the `demand` family in LogMark.svelte.
-->
<script lang="ts">
	import LogMark from '../LogMark.svelte';

	interface Props {
		/** Edge length in px. */
		size?: number;
	}

	const { size = 16 }: Props = $props();
</script>

<!-- data-peek-point: where a card opened from a button around the mark aims its arrow (PeekLayer). -->
<span class="demand-hand" data-peek-point style:width="{size}px" style:height="{size}px" aria-hidden="true">
	<LogMark family="demand" />
</span>

<style>
	.demand-hand {
		display: inline-flex;
		flex: none;
		color: var(--color-danger);
	}
</style>
