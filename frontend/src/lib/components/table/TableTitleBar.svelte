<!--
  TableTitleBar.svelte — the top row of the table page: Home, the table's title,
  the Rankings podium and Help. Nothing else.

  The bar is as wide as the column group below it, and centred with it (owner,
  2026-12-11): `--table-group`, set by the table page per layout. At a phone, or
  a window narrower than the group, that is the whole window, so the bar runs to
  the screen's edge. Past the group's cap (440 for one column, 888 for two, 1336
  for three) the bar stops at the columns' outer edges, and Home and Help sit
  there. Home and Help keep the gutter (`--layout-gutter`, the chips' gutter)
  in from the bar's edge, so their icons line up with the columns' content.
  So the bar has no side padding: each 44px tap box runs to the bar's edge, and
  its 20px icon is pinned `--layout-gutter` in from that edge, which keeps the
  icon's edge in line with the chips and gives the title 16px more.
  The cost, accepted: on desktop the hover tint fills the whole box, so the icon
  looks off-centre in it. Help's pin is a prop (`atEdge`) because the same button
  sits in the site header and on the home page, where the padded bar still wants
  it centred. The podium sits against Help and is unchanged.

  The title's side margins are 4px (`--space-1`), not 8 (owner, 2026-12-11): with
  the podium the room is 227px at 375px, and 8px more is what fits the longest
  title, "Row 13 · Clandestinely Liaise" (232.7px in Spectral 18px), and the plan
  names on rows 10-13 that were a few pixels over. Both `max-width` calcs
  subtract those margins, so they move with them. The focus rings of Home and
  Help are drawn inside their boxes (`outline-offset: -2px`): the boxes now run
  to the screen's edge, where an outside ring would be clipped.

  The podium opens the Rankings sheet (RankingsSheet) from every pane, and is
  absent, not disabled, only in the lobby: it is there from the Prologue's first round (owner,
  2026-12-11), where the sheet is the live board for the real viewer. A spacer after Home, the
  width of the podium, keeps the title centred while the podium is there: Home and
  the spacer make the same width as the podium and Help, which sit against each
  other. When the title is too long for its room, the spacer gives up its width
  first, so the title shifts left into it; only once the spacer is gone does the
  title shorten with its ellipsis.

  When the title's words change while the player watches, it turns over like a ledger line, at
  the who-line's moment. It never unmounts and its words change as a step jumps to a new panel,
  so it carries the turn a newly mounted heading can't (owner, 2026-12-11, "Motion").

  The title names the middle level of detail ("Row 6 · Seek Answers",
  "Row 6 · Prepare", "Prologue · Round 2"): the phase alone is too coarse
  to earn the space, and the finer step belongs to the Play pane. It is built by
  tableTitle() from the game, the row state's `title_step` and its plan
  fields, and the Prologue's open round, the same words the profile page shows for this table. The bar
  sits above the columns at the width of the group, because it is about the whole
  table and not one pane.
-->
<script lang="ts">
	import { resolve } from '$app/paths';
	import HelpButton from '#lib/components/HelpButton.svelte';
	import RankingsSheet from '#lib/components/table/RankingsSheet.svelte';
	import LedgerTurn from '#lib/components/shared/LedgerTurn.svelte';
	import type { Game, Player, ProjectedRankings, Ranking } from '#lib/api/index.js';
	import { podiumShown } from '#lib/record/rankingsSheet.js';
	import type { BoardStore } from '#lib/prologue/boardStore.svelte.js';

	interface Props {
		title: string;
		gameId: string;
		route: string;
		phase?: string;
		/** What the podium needs. `game` is null until the table has loaded. */
		game?: Game | null;
		players?: Player[];
		rankings?: Ranking[];
		projected?: ProjectedRankings | null;
		currentPlayerID?: number | null;
		onRankingsOpen?: () => void;
		/** The podium's blue dot, the latest rank update, and the report that the
		 *  player has had it on screen (see RankingsSheet). */
		rankingsNew?: boolean;
		latestRankingUpdate?: number | null;
		onRankingsSeen?: (update: number) => void;
		/** The sheet is open (bindable: the Prologue's "Rankings ›" row opens it from the Play pane). */
		rankingsOpen?: boolean;
		/** The Prologue's board, published by its view; given only while the phase is the Prologue. */
		prologueBoard?: Pick<BoardStore, 'live' | 'scores'> | null;
	}

	let {
		title,
		gameId,
		route,
		phase,
		game = null,
		players = [],
		rankings = [],
		projected = null,
		currentPlayerID = null,
		onRankingsOpen,
		rankingsNew = false,
		latestRankingUpdate = null,
		onRankingsSeen,
		rankingsOpen = $bindable(false),
		prologueBoard = null,
	}: Props = $props();

	const showPodium = $derived(podiumShown(game));
</script>

{#snippet titleWords(words: string)}<span class="title-words">{words}</span>{/snippet}

<header class={['title-bar', { 'with-podium': showPodium }]}>
	<a class="home" href={resolve('/profile')} aria-label="Home">
		<svg
			viewBox="0 0 24 24"
			width="20"
			height="20"
			fill="none"
			stroke="currentColor"
			stroke-width="2"
			stroke-linecap="round"
			stroke-linejoin="round"
			aria-hidden="true"
		>
			<path d="M3.5 11L12 4l8.5 7M6 9.5V20h12V9.5" />
		</svg>
	</a>
	{#if showPodium}<span class="balance" aria-hidden="true"></span>{/if}
	<!-- When the words change while the player watches, they turn over with the who-line, and
	     carry the turn across a hand-off the who-line can't (LedgerTurn). -->
	<h1 class="title">
		<LedgerTurn value={title} words={title} children={titleWords} />
	</h1>
	{#if showPodium}
		<RankingsSheet
			{players}
			{rankings}
			{projected}
			{currentPlayerID}
			onOpen={onRankingsOpen}
			newDot={rankingsNew}
			latestUpdate={latestRankingUpdate}
			onSeen={onRankingsSeen}
			bind:open={rankingsOpen}
			prologue={prologueBoard}
		/>
	{/if}
	<HelpButton {gameId} {route} {phase} atEdge />
</header>

<style>
	/* No gap between the flex items: the title's margins are the gap on each side
	   of it, so the podium and Help sit against each other. */
	.title-bar {
		display: flex;
		align-items: center;
		flex: none;
		/* The column group's width, centred (see the header): the window when it is
		   narrower. */
		width: min(100%, var(--table-group));
		margin-inline: auto;
		min-height: var(--layout-title-bar);
		/* No side padding: the tap boxes of Home and Help run to the bar's edge,
		   and each pins its icon the gutter in (see the header). */
		padding: 0;
	}

	.home {
		display: inline-flex;
		align-items: center;
		/* The box stays 44px wide (border-box); the icon is pinned the gutter in from
		   the screen's edge, not centred. */
		box-sizing: border-box;
		justify-content: flex-start;
		padding-left: var(--layout-gutter);
		width: var(--size-tap);
		height: var(--size-tap);
		flex: none;
		color: var(--color-text-secondary);
		border-radius: var(--radius-control);
		text-decoration: none;
	}
	/* Where the podium's mirror image would be: as wide as the podium, so Home and
	   the spacer make the width of the podium and Help. It is the only item that
	   shrinks (the title's shrink factor is 0), so when the title overflows, the
	   spacer gives up all of the overflow and the title moves left into the room. */
	.balance {
		flex: 0 1 auto;
		min-width: 0;
		width: var(--size-tap);
		height: var(--size-tap);
	}
	/* With the podium there is one more button on the right, so one more tap
	   target comes off the room the title can take. */
	.title-bar.with-podium .title {
		max-width: calc(100% - 3 * var(--size-tap) - 2 * var(--space-1));
	}
	.home:hover {
		color: var(--color-text);
		background: var(--color-surface);
	}
	.home:focus-visible {
		outline: 2px solid var(--color-you);
		outline-offset: -2px;
	}

	/* The game's colour, at the heading size. It takes the room between the two
	   groups, so while it fits it sits centred over the bar. It never shrinks
	   (flex-shrink 0): any shrink, even a fraction of a pixel, makes the box
	   narrower than the text and draws the ellipsis while the spacer still has
	   room. Instead it is capped by max-width at the room left once the spacer is
	   gone, so the title can't push the podium off the bar. One line: a long
	   title shortens rather than growing the bar. */
	.title {
		flex: 1 0 auto;
		min-width: 0;
		max-width: calc(100% - 2 * var(--size-tap) - 2 * var(--space-1));
		margin: 0 var(--space-1);
		text-align: center;
		font-size: var(--text-heading);
		font-weight: 400;
		color: var(--color-accent);
	}
	/* The ellipsis is on the words, not the heading, so a turning line can lift out of its box. */
	.title-words {
		display: block;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
</style>
