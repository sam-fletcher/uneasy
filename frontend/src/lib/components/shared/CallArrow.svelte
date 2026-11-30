<!--
  CallArrow.svelte — the arrow of a bout's call: up for "higher", down for "lower".

  Drawn as SVG, never the Unicode arrows, which come from whichever font carries
  them (the log marks' lesson). It stands in for the opener's die face while the
  bout is open, sits before the word under a played die that opened its bout, and
  sits in the sentence "hal calls ↑ higher with …". Colour is inherited.
-->
<script lang="ts">
	interface Props {
		call: 'high' | 'low';
		/** Edge length in px. */
		size?: number;
		/** Heavier line, for the small one beside a word. */
		bold?: boolean;
	}
	const { call, size = 16, bold = false }: Props = $props();
</script>

<svg
	class="call-arrow"
	data-call={call}
	viewBox="0 0 24 24"
	width={size}
	height={size}
	fill="none"
	stroke="currentColor"
	stroke-width={bold ? 2.5 : 2}
	stroke-linecap="round"
	stroke-linejoin="round"
	aria-hidden="true"
>
	{#if call === 'high'}
		<path d="M12 19V5M6 11l6-6 6 6" />
	{:else}
		<path d="M12 5v14M6 13l6 6 6-6" />
	{/if}
</svg>

<style>
	.call-arrow {
		flex: none;
		vertical-align: -2px;
	}
</style>
