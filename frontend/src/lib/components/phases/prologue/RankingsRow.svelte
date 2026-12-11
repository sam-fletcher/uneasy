<!-- RankingsRow.svelte
  "Rankings ›": the Play pane's one way into the Rankings sheet during the Prologue's choosing.

  It was a disclosure, "Your standing", whose subtitle was a strip of five squares per track with the
  viewer's rank filled in, and whose body was the live board. It is a link row now (owner, 2026-12-11;
  DECISIONS, "Screen anatomy" → "Prologue score updates"): the board lives in the title bar's Rankings
  sheet, which the podium opens from every pane, and this row opens that same sheet. The strip went
  with the disclosure: inside a watcher's copy it drew the COPIED player's ranks, so right after a
  claim "Your standing" showed the next player's standing, and a section aimed at you inside a copy
  confuses (the owner). The sheet is always the real viewer's.

  The row is the podium (the rankings' log mark, as in the title bar), "Rankings", and under it the
  tracks' full names, "Power · Knowledge · Esteem" (the owner's idea: somewhere in the play area the
  codes POW, KNO and EST are spelled out, so they read), then the › every row has that opens
  ELSEWHERE (tapRow.css). It carries no blue dot, no pips and no board: nothing in it depends on whose
  screen this is, so a copy draws it as it is, and it reads the same for everyone.
-->
<script lang="ts">
	import ChecklistRow from '#lib/components/shared/ChecklistRow.svelte';
	import LogMark from '#lib/components/LogMark.svelte';
	import { POINT_TRACKS } from '#lib/prologue/points.js';
	import { labelForTrack } from '#lib/prologue/choosing.js';

	interface Props {
		/** Opens the Rankings sheet in the title bar. */
		onOpen?: () => void;
	}

	let { onOpen }: Props = $props();

	/** "Power · Knowledge · Esteem", from the one table that names the tracks, so a rename moves it. */
	const SUBTITLE = POINT_TRACKS.map((t) => labelForTrack(t)).join(' · ');
</script>

{#snippet podiumGlyph()}
	<!-- LogMark fills the box it is given: 16px, the size ChecklistRow's glyph slot draws every mark at. -->
	<span class="rankings-mark"><LogMark family="ranking" /></span>
{/snippet}

<ChecklistRow title="Rankings" subtitle={SUBTITLE} action="navigate" onSelect={() => onOpen?.()} glyph={podiumGlyph} />

<style>
	.rankings-mark {
		display: block;
		width: 16px;
		height: 16px;
	}
</style>
