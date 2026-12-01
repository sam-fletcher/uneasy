<!--
  RankingsSheet.svelte — the podium button in the title bar and the Rankings
  sheet it opens.

  One sheet, the same for every seat: the focus player, everyone else, a
  stand-in, and a player who prepared nothing. Nobody acts in it. It slides up
  like Help (RetinueSheet, hosted by the Play column on the table page), so the
  chat is never darkened.

  While a ranking update is ahead two chips sit above the board, "Now" first and
  then "After row N". Now is a fact and After a guess, so it always opens on
  Now. After is the board as the next update leaves it, from the plans already
  prepared, with an arrow on each piece that moves. The warning that the guess
  can change sits UNDER the board, so the board never shifts when the chips flip:
  anything that isn't the board goes below it, and Now has nothing below. From
  row 13, through the Shake-Up and game over, there is no update to guess at and
  the sheet is the Now board alone, with no chips.

  The button is absent, not disabled, before all three tracks are set.
-->
<script lang="ts">
	import '$lib/components/shared/modalShell.css';
	import RetinueSheet from '$lib/components/RetinueSheet.svelte';
	import TrackBoard from '$lib/components/phases/prologue/TrackBoard.svelte';
	import Chip from '$lib/components/shared/Chip.svelte';
	import Notice from '$lib/components/shared/Notice.svelte';
	import LogMark from '$lib/components/LogMark.svelte';
	import type { Player, ProjectedRankings, Ranking } from '$lib/api';
	import { marksOf } from '$lib/projectedRankings';
	import {
		afterLabel, afterWarning, shownTab, withBoardIDs, type RankingsTab,
	} from '$lib/rankingsSheet';

	interface Props {
		players: Player[];
		rankings: Ranking[];
		projected: ProjectedRankings | null;
		currentPlayerID: number | null;
		/** Asked for as the sheet opens, so a board that missed an event (a
		 *  dropped socket) is current by the time anyone reads it. */
		onOpen?: () => void;
	}

	const { players, rankings, projected, currentPlayerID, onOpen }: Props = $props();

	let open = $state(false);
	// What the player picked, and for which update (see shownTab).
	let picked = $state<{ tab: RankingsTab; afterRow: number | null }>({ tab: 'now', afterRow: null });
	const tab = $derived(shownTab(picked, projected));

	const afterRankings = $derived(projected ? withBoardIDs(projected.rankings) : []);
	const afterMarks = $derived(projected ? marksOf(projected.moves) : null);
	// The Now board carries no arrows but keeps the strip they use (see TrackBoard).
	const noMarks = new Map() as ReturnType<typeof marksOf>;

	function openSheet() {
		picked = { tab: 'now', afterRow: null };
		open = true;
		onOpen?.();
	}
</script>

<button type="button" class="podium-button" onclick={openSheet} aria-label="Rankings">
	<span class="podium-mark"><LogMark family="ranking" /></span>
</button>

<RetinueSheet {open} onClose={() => (open = false)}>
	<div class="rankings-sheet">
		<h3 class="sheet-title">Rankings</h3>
		{#if projected}
			<nav class="rankings-tabs" aria-label="Which board">
				<Chip kind="tab" compact selected={tab === 'now'} onclick={() => (picked = { tab: 'now', afterRow: null })}>
					Now
				</Chip>
				<Chip
					kind="tab"
					compact
					selected={tab === 'after'}
					onclick={() => (picked = { tab: 'after', afterRow: projected.after_row })}
				>
					{afterLabel(projected.after_row)}
				</Chip>
			</nav>
		{/if}
		{#if projected && tab === 'after'}
			<TrackBoard
				{players}
				rankings={afterRankings}
				{currentPlayerID}
				showCards={false}
				activeTrack={null}
				marks={afterMarks}
			/>
			<!-- Below the board, and only here. -->
			<Notice tone="warning">{afterWarning(projected.after_row)}</Notice>
		{:else}
			<TrackBoard
				{players}
				{rankings}
				{currentPlayerID}
				showCards={false}
				activeTrack={null}
				marks={projected ? noMarks : null}
			/>
			{#if projected}
				<!-- Nothing shows under Now, but the sheet is anchored to the bottom of
				     the column, so a sheet a notice shorter would sit lower and the
				     board would jump when the chips flip. The After warning's own text,
				     hidden, holds its room (the board never moves, as ruled). -->
				<div class="warning-room" aria-hidden="true">
					<Notice tone="warning">{afterWarning(projected.after_row)}</Notice>
				</div>
			{/if}
		{/if}
	</div>
</RetinueSheet>

<style>
	.podium-button {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: var(--size-tap);
		height: var(--size-tap);
		flex: none;
		padding: 0;
		color: var(--color-text-secondary);
		background: none;
		border: none;
		border-radius: var(--radius-control);
		cursor: pointer;
	}
	.podium-button:hover { color: var(--color-text); background: var(--color-surface); }
	.podium-button:focus-visible { outline: 2px solid var(--color-you); outline-offset: 2px; }
	/* The house mark at the title bar's icon size, in secondary like Home and Help. */
	.podium-mark { display: inline-flex; width: 20px; height: 20px; }
	.podium-mark :global(.mark) { width: 100%; height: 100%; }

	.rankings-sheet {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}
	.warning-room { visibility: hidden; }
	.rankings-tabs {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: var(--space-2);
	}
</style>
