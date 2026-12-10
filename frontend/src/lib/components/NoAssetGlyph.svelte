<!--
	NoAssetGlyph.svelte

	A dashed square: "a slot that brings no asset". It stands where an asset's type icon
	would (AssetTypeIcon) for a Prologue card slot that makes and takes nothing, a slot ANY:
	the glyph is the asset you get, the code beside it is the track, and here the glyph says
	there is no asset. The dashed outline is the house mark for an empty place where a piece
	would go (the empty marginalia slot, the ranking board's unranked outline, the dummies'
	slots on the standing strip, a cancelled die), and this joins that family (STYLE_GUIDE,
	"Dashed outline"). Owner ruling 2026-12-09, which rejected a dashed circle (reads as a draft),
	the ∅ sign (a fallback font, and a maths symbol), a cross or strike (reads as refused) and
	no glyph at all (looks like a gap, and two heart makes read like two slot ANYs).

	Same idiom as AssetTypeIcon: 24×24 viewBox, stroke=currentColor, stroke-width 2, round
	caps and joins; the path is Tabler's `square-dashed` (MIT). It takes the colour of whatever
	it sits in, so it wears its slot's own ink, never dimmed.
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
		stroke-linejoin="round"
		aria-hidden="true"
	>
		<path d="M5 3a2 2 0 0 0 -2 2" />
		<path d="M19 3a2 2 0 0 1 2 2" />
		<path d="M21 19a2 2 0 0 1 -2 2" />
		<path d="M5 21a2 2 0 0 1 -2 -2" />
		<path d="M9 3h1" />
		<path d="M9 21h1" />
		<path d="M14 3h1" />
		<path d="M14 21h1" />
		<path d="M3 9v1" />
		<path d="M21 9v1" />
		<path d="M3 14v1" />
		<path d="M21 14v1" />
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
