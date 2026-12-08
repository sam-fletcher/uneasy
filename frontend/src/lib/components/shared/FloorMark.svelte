<!--
  FloorMark.svelte — the floor arrow: an up arrow standing on a line, "from here
  up". It marks a Tones tile someone else holds, the one you can raise but can't
  lower (owner, 2026-12-07; DECISIONS, "Shared tones"). It stays true at every
  level: on Never it is the floor and the ceiling both. Your own tiles, ties
  (yours is as strict as theirs) and untouched ones carry none.

  Drawn once, for the tile's top corner and for the key's line. Colour is
  INHERITED (white, on the tone fills); the house line idiom (24x24, 2-unit
  stroke, round ends). About 16px on a tile, 14px on the key's grey chip.
  Decoration unless given a `label`.
-->
<script lang="ts">
	interface Props {
		/** Edge length in px. */
		size?: number;
		/** Accessible name, when no words beside the mark say it. */
		label?: string;
	}

	const { size = 16, label }: Props = $props();
</script>

<svg
	class="floor-mark"
	viewBox="0 0 24 24"
	width={size}
	height={size}
	fill="none"
	stroke="currentColor"
	stroke-width="2"
	stroke-linecap="round"
	stroke-linejoin="round"
	role={label ? 'img' : undefined}
	aria-label={label}
	aria-hidden={label ? undefined : 'true'}
>
	<path d="M12 17V6 M7.5 10.5L12 6l4.5 4.5 M6 20.5h12" />
</svg>

<style>
	.floor-mark {
		display: block;
		flex: none;
	}
</style>
