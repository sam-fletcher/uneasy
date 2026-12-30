<!-- RankMark.svelte
  The rank mark at the start of a row the player can pick: what preparing that
  plan does to their own rank on its track at the NEXT rank update (owner's
  ruling, "Preparing a plan", 2026-11-29).

      up    ↑ climbs
      down  ↓ falls even so

  Two arrows mean more than one place, ↑ or ↓.
      hold  =  holds where they would otherwise have fallen: it defends

  Secondary text colour, like every row mark. Drawn as strokes, not typed as
  arrows: a typed arrow comes from whichever font carries it (the Unicode-marks
  rule, LOG_MARKS), and the two-line equals sign was chosen over a shield (a glyph
  already used elsewhere in the app), an anchor (blurs at 20px) and a rampart
  ("block" is taken). The mark is a picture with a name: a bare arrow says
  nothing to a screen reader.

  A row with nothing to mark draws an empty slot of the same width, so the plan
  names stay in line.
-->
<script lang="ts">
	import type { RankMark } from '#lib/api/index.js';
	import { rankMarkName } from '#lib/plans/planRows.js';

	interface Props {
		mark: RankMark;
		/** Places climbed or fallen; 2 or more draws the double arrow. */
		shift?: number;
		/** Replaces the plan page's accessible name. Those names speak to the
		 *  player choosing a plan ("even so"); the Rankings sheet's After board
		 *  names a player instead. */
		label?: string;
	}
	const { mark, shift = 1, label }: Props = $props();

	const PATH = $derived(
		mark === 'up'
			? shift >= 2
				? 'M12 21V9.5M6 15.5l6-6 6 6M6 9l6-6 6 6'
				: 'M12 19.5V5M6 11l6-6 6 6'
			: mark === 'down'
				? shift >= 2
					? 'M12 3V14.5M6 8.5l6 6 6-6M6 15l6 6 6-6'
					: 'M12 4.5V19M6 13l6 6 6-6'
				: mark === 'hold'
					? 'M5 9.5h14M5 14.5h14'
					: '',
	);
</script>

<span class="rank-mark" data-mark={mark || undefined}>
	{#if mark}
		<svg
			viewBox="0 0 24 24"
			width="20"
			height="20"
			fill="none"
			stroke="currentColor"
			stroke-width="2"
			stroke-linecap="round"
			stroke-linejoin="round"
			role="img"
			aria-label={label ?? rankMarkName(mark, shift)}
		>
			<path d={PATH} />
		</svg>
	{/if}
</span>

<style>
	.rank-mark {
		display: inline-flex;
		align-items: center;
		justify-content: flex-start;
		flex: none;
		width: 20px;
		height: 20px;
		color: var(--color-text-secondary);
	}
</style>
