<!--
  HashGlyph.svelte — the # of the "Name an asset" tab over the message box.

  Drawn, not typed, for the reason AtGlyph is. House icon idiom, the same as
  AtGlyph: 24×24 viewBox, stroke=currentColor, stroke-width 2, round
  caps/joins. Colour comes from the caller.
-->
<script lang="ts">
	let { size = 20 }: { /** Glyph edge length, any CSS length (number = px). */ size?: number | string } = $props();
</script>

<svg
	viewBox="0 0 24 24"
	width={size}
	height={size}
	fill="none"
	stroke="currentColor"
	stroke-width="2"
	stroke-linecap="round"
	stroke-linejoin="round"
	aria-hidden="true"
>
	<path d="M5 9h14M5 15h14M11 4L7 20M17 4l-4 16" />
</svg>

<style>
	/* The component owns its box: callers are flex containers, and a bare svg
	   there shrinks below its width attribute (HelpGlyph's note). */
	svg {
		display: block;
		flex-shrink: 0;
	}
</style>
