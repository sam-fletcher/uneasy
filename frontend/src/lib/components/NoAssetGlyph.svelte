<!--
	NoAssetGlyph.svelte

	A short dash: "a slot that brings no asset". It stands where an asset's type icon
	would (AssetTypeIcon) for a Prologue card slot that makes and takes nothing, a slot ANY:
	the glyph is the asset you get, the code beside it is the track, and here the glyph says
	there is no asset. Owner ruling 2026-12-10, replacing the dashed square of 2026-12-09:
	at 13px the detailed glyphs read as mush, while a plain dash is so much smaller and simpler
	that it stands out as a different kind of thing and reads as "nothing here". The dashed
	square had also read as an open slot to fill, because the house draws empty places for a
	piece (an empty marginalia slot) that way. So the dash means "nothing", and the dashed
	outline stays the family for "an empty space to fill" (docs/style/components/prologue.md).

	Same idiom as AssetTypeIcon: 24×24 viewBox, stroke=currentColor, stroke-width 2, round
	caps. One horizontal stroke, shorter than Tabler's `minus` (M5 12h14), so it sits in the
	middle of the box and reads smaller than the icons beside it. It takes the colour of
	whatever it sits in, so it wears its slot's own ink, never dimmed.
-->
<script lang="ts">
	let { size = 16 }: { size?: number } = $props();
</script>

<span class="no-asset-glyph" title="No asset" aria-label="no asset" role="img">
	<svg
		viewBox="0 0 24 24"
		width={size}
		height={size}
		fill="none"
		stroke="currentColor"
		stroke-width="2"
		stroke-linecap="round"
		aria-hidden="true"
	>
		<path d="M8 12h8" />
	</svg>
</span>

<style>
	.no-asset-glyph {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex-shrink: 0;
		color: inherit;
	}
</style>
