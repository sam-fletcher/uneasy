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

  THE PROLOGUE (owner, 2026-12-11; DECISIONS, "Screen anatomy" → "Prologue score updates"). The
  button is there from the Prologue's first round, and the sheet is the live board alone: every
  player's number, the viewer's own in deep gold, their own sealed peer on their box and everyone
  else's as lines under it. No Now/After chips and no warning, because no rank update is ahead. It is
  drawn for the real viewer (`currentPlayerID`), never for the player whose copy the Play pane shows,
  and it is the same from every pane. Through the closing it is the closing's final board. The page's
  Prologue view publishes the board (prologue/boardStore.svelte.ts); no dot is ever lit by a claim or a
  round's end, the Prologue's own update (row 1) is the first one.

  The button is absent, not disabled, before the Prologue begins.

  A blue dot lies on the podium glyph's corner while a rank update has landed that the
  player hasn't seen (NewDot, the corner placement the tabs use; the page owns the
  marker). Opening the sheet, on either chip, is what clears it. While the sheet
  is open the latest update counts as seen, so one that lands under the player's
  eyes (the row advance) never lights the dot for them.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import '#lib/components/shared/modalShell.css';
	import RetinueSheet from '#lib/components/RetinueSheet.svelte';
	import TrackBoard from '#lib/components/phases/prologue/TrackBoard.svelte';
	import Chip from '#lib/components/shared/Chip.svelte';
	import Notice from '#lib/components/shared/Notice.svelte';
	import LogMark from '#lib/components/LogMark.svelte';
	import HelpMark from '#lib/components/HelpMark.svelte';
	import type { Player, ProjectedRankings, Ranking } from '#lib/api/index.js';
	import CornerMark from '#lib/components/shared/CornerMark.svelte';
	import { marksOf } from '#lib/record/projectedRankings.js';
	import {
		afterLabel,
		afterWarning,
		prologueSheetBoard,
		shownTab,
		withBoardIDs,
		type RankingsTab,
	} from '#lib/record/rankingsSheet.js';
	import type { BoardStore } from '#lib/prologue/boardStore.svelte.js';

	interface Props {
		players: Player[];
		rankings: Ranking[];
		projected: ProjectedRankings | null;
		currentPlayerID: number | null;
		/** Asked for as the sheet opens, so a board that missed an event (a
		 *  dropped socket) is current by the time anyone reads it. */
		onOpen?: () => void;
		/** The podium carries the blue dot: a rank update has landed that this
		 *  player hasn't seen. */
		newDot?: boolean;
		/** The latest update that has landed (latestRankingUpdate), null before any. */
		latestUpdate?: number | null;
		/** The player has the sheet on screen with this update in it: the page
		 *  records it as seen. Called as the sheet opens and again whenever the
		 *  latest update changes while it stays open. */
		onSeen?: (update: number) => void;
		/** The sheet is open. Bindable, so the page can open it from elsewhere (the Play pane's
		 *  "Rankings ›" row) and the two ways in behave alike: either one asks for a fresh board. */
		open?: boolean;
		/** In the Prologue: the board its view publishes. Present means the Prologue: the live board,
		 *  with no chips and no warning. Absent in every other phase. */
		prologue?: Pick<BoardStore, 'live' | 'scores'> | null;
	}

	let {
		players,
		rankings,
		projected,
		currentPlayerID,
		onOpen,
		newDot = false,
		latestUpdate = null,
		onSeen,
		open = $bindable(false),
		prologue = null,
	}: Props = $props();

	// What the player picked, and for which update (see shownTab).
	let picked = $state<{ tab: RankingsTab; afterRow: number | null }>({ tab: 'now', afterRow: null });
	const tab = $derived(shownTab(picked, projected));

	const afterRankings = $derived(projected ? withBoardIDs(projected.rankings) : []);
	const afterMarks = $derived(projected ? marksOf(projected.moves) : null);
	// The Now board carries no arrows but keeps the strip they use (see TrackBoard).
	const noMarks = new Map() as ReturnType<typeof marksOf>;

	const prologueBoard = $derived(prologue ? prologueSheetBoard(prologue) : null);

	// Opening, by the podium or from elsewhere, starts on Now and asks for a fresh board. A plain `let`
	// remembers the last value: only a change to open fires, not every re-run.
	let wasOpen = false;
	$effect(() => {
		const now = open;
		if (now && !wasOpen)
			untrack(() => {
				picked = { tab: 'now', afterRow: null };
				onOpen?.();
			});
		wasOpen = now;
	});

	// Open on the latest update, or it lands while open: either way the player is
	// looking at it. It also re-runs when the dot itself changes, because the
	// page's marker can arrive after the sheet is open (a table painted from its
	// snapshot shows the podium before /state has said what this player has seen):
	// the dot then lights under an open sheet and must be reported at once, or it
	// would still be lit when the sheet closes. Untracked beyond that, so only
	// `open`, the update and the dot re-run this, not whatever the page's handler reads.
	$effect(() => {
		if (!open || latestUpdate == null || !newDot) return;
		const update = latestUpdate;
		untrack(() => onSeen?.(update));
	});
</script>

<!-- The dot has no words of its own: the button's name carries them, as a chip's
     aria-label does (CornerMark). -->
<button
	type="button"
	class="podium-button"
	onclick={() => (open = true)}
	aria-label={newDot ? 'Rankings, new update' : 'Rankings'}
>
	<!-- The dot (the blue "new" CornerMark, which NewDot corner draws) lies on the
	     glyph's corner, as a tab's lies on its label's, not on the corner of the
	     44px tap box around it. It has no words of its own, so it is hidden from a
	     screen reader: the button's name says "new update". -->
	<span class="podium-mark">
		<LogMark family="ranking" />
		{#if newDot}<CornerMark tone="new" />{/if}
	</span>
</button>

<RetinueSheet {open} onClose={() => (open = false)}>
	<div class="rankings-sheet">
		<!-- The title and its "?" (owner, 2026-12-13; DECISIONS, "Concepts where they're met"): what the
		     ranks are and what they do is Help's Rankings tab. In every phase and for every seat, since the
		     sheet is the same for everyone. Beside the heading, not in it, so its words stay the title,
		     as on "Your Retinue". 44×44: the title is 44px tall and alone on its line. -->
		<div class="title-line">
			<h3 class="sheet-title">Rankings</h3>
			<HelpMark tab="rankings" topic="the rankings" />
		</div>
		{#if prologue}
			<!-- The Prologue: one board, drawn for the real viewer (currentPlayerID, never a copy's player). -->
			{#if prologueBoard === 'live'}
				<TrackBoard plansPeek {players} {rankings} {currentPlayerID} live={prologue.live} />
			{:else if prologueBoard === 'final'}
				<TrackBoard plansPeek {players} {rankings} {currentPlayerID} scores={prologue.scores} />
			{:else}
				<TrackBoard plansPeek {players} {rankings} {currentPlayerID} />
			{/if}
		{:else}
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
				<TrackBoard plansPeek {players} rankings={afterRankings} {currentPlayerID} marks={afterMarks} />
				<!-- Below the board, and only here. -->
				<Notice tone="warning">{afterWarning(projected.after_row)}</Notice>
			{:else}
				<TrackBoard plansPeek {players} {rankings} {currentPlayerID} marks={projected ? noMarks : null} />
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
	.podium-button:hover {
		color: var(--color-text);
		background: var(--color-surface);
	}
	/* The dot's ring is the page background, to cut it out of what it lies on; on
	   hover the button is a surface, so the ring follows or a bg-coloured halo shows. */
	.podium-button:hover :global(.corner-mark) {
		box-shadow: 0 0 0 2px var(--color-surface);
	}
	.podium-button:focus-visible {
		outline: 2px solid var(--color-you);
		outline-offset: 2px;
	}
	/* The house mark at the title bar's icon size, in secondary like Home and Help. */
	.podium-mark {
		position: relative;
		display: inline-flex;
		width: 20px;
		height: 20px;
	}
	.podium-mark :global(.mark) {
		width: 100%;
		height: 100%;
	}

	.rankings-sheet {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}
	/* The title and its "?": one run. The run, not the title, keeps clear of the close button and
	   keeps the title's space below, so the board sits where it did before the mark. */
	.title-line {
		display: flex;
		align-items: center;
		min-width: 0;
		margin-bottom: var(--space-2);
		padding-right: calc(var(--space-5) * 2);
	}
	.title-line .sheet-title {
		padding-right: 0;
		margin-bottom: 0;
	}
	.warning-room {
		visibility: hidden;
	}
	.rankings-tabs {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: var(--space-2);
	}
</style>
