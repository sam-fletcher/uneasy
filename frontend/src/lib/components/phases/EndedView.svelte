<!-- EndedView.svelte
  Ended phase: one line of thanks and the final standings.

  The heading ("Final standings") is the table page's, drawn with no who-line
  because the game waits on no one (lib/table/stepHeading.ts, `alone`). What is left is
  the closing words and then the same recap the Prologue's closing ends on
  (shared/StandingsRecap): the track board with every player at their real place,
  a row per player with their assets by type, and the Laws and Rumors rows.

  Nothing is sorted by total and nothing is renumbered: the game names no winner,
  and a player at rank 2 keeps a 2 even where a dummy holds the 1 (the board
  leaves the dummies' ranks empty). Assets are shown because they measure how a
  player did as much as ranks do. (Round 8, "Screens outside a plan" in the
  decisions file.)
-->
<script lang="ts">
	import StandingsRecap from '#lib/components/shared/StandingsRecap.svelte';
	import type { Asset, Law, Player, Ranking, Rumor } from '#lib/api/index.js';

	let {
		rankings,
		players,
		assets,
		laws,
		rumors,
		currentPlayerID,
		onOpenRetinue,
		onOpenLaws,
		onOpenRumors,
	}: {
		rankings: Ranking[];
		players: Player[];
		assets: Asset[];
		laws: Law[];
		rumors: Rumor[];
		currentPlayerID: number | null;
		onOpenRetinue?: (playerID: number) => void;
		onOpenLaws?: () => void;
		onOpenRumors?: () => void;
	} = $props();
</script>

<div class="phase-view ended">
	<p class="closing">The public record is sealed. Thank you for playing.</p>
	{#if rankings.length > 0}
		<StandingsRecap
			{players}
			{rankings}
			{assets}
			{laws}
			{rumors}
			{currentPlayerID}
			{onOpenRetinue}
			{onOpenLaws}
			{onOpenRumors}
		/>
	{/if}
</div>

<style>
	/* 8px from the sides (the screen gutter), so the content shares a left edge
	   with the page's heading above it; 24 above is the gap between the heading and the first
	   line, and between the line and the recap. */
	.phase-view {
		position: relative;
		flex: 1;
		display: flex;
		flex-direction: column;
		padding: var(--space-5) var(--layout-gutter) var(--space-4);
		gap: var(--space-5);
		overflow-y: auto;
		min-height: 0;
	}
	.closing {
		margin: 0;
		font-size: var(--text-body);
		line-height: 1.5;
	}
</style>
