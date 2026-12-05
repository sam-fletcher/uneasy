<!--
  SendGlyph.svelte — the paper plane on the Send button.

  Drawn, not typed: a typed arrow or plane comes from whichever font a platform
  carries. House icon idiom, same as AtGlyph/FlagGlyph: 24×24 viewBox,
  stroke=currentColor, stroke-width 2, round caps/joins. The button's own ink
  colours it (dark on the deep gold, faint while greyed out).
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
	<path d="M4 12l16-8-6 16-2.5-6.5z" />
</svg>

<style>
	/* The component owns its box: callers are flex containers, and a bare svg
	   there shrinks below its width attribute (HelpGlyph's note). */
	svg {
		display: block;
		flex-shrink: 0;
	}
</style>
