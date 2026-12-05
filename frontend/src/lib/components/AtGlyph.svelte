<!--
  AtGlyph.svelte — the @ that opens the mention list in the message box.

  Drawn, not typed: an "@" character comes from whichever font a platform
  carries, and it sits at a different weight and height in each. House icon
  idiom, same as SendGlyph/FlagGlyph: 24×24 viewBox, stroke=currentColor,
  stroke-width 2, round caps/joins. Colour comes from the caller (the box's
  secondary text).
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
	<path d="M12 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8zM16 12v1.5a2.5 2.5 0 0 0 5 0V12a9 9 0 1 0-4 7.5" />
</svg>

<style>
	/* The component owns its box: callers are flex containers, and a bare svg
	   there shrinks below its width attribute (HelpGlyph's note). */
	svg {
		display: block;
		flex-shrink: 0;
	}
</style>
