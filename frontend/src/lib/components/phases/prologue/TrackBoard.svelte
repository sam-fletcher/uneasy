<!-- TrackBoard.svelte
  The three-track board: every player at their rank on each track, with their number on it. It draws
  the Prologue's live standing in choosing (the points and the order, computed by the server and sent: standing.ts), the closing's final standing
  (the persisted rankings with the scores kept when they were written) and, with neither, a plain
  ladder (the Rankings sheet and the end screen, whose ranks have moved since).

  What the board is FOR: the relative position of every player across the three tracks. The shared
  rank gutter exists because cross-track comparison is the whole point. A player's position on a
  track is their points on it, highest first; level players are parted by whose last claim came
  first, and a line under the board says so when two are level (DECISIONS, "Points replace ANY: the
  screens"). Nothing on the board names a lateness or a cost: the numbers are the totals.

  Every track starts at 100 on screen (display only), so nobody reads a minus sign. The numbers are
  14px in the secondary parchment and the viewer's own is deep gold, the colour of their square in
  Your standing's strip. The dummy's rank stays an empty row.

  THE LIVE BOARD IS THE SAME FOR EVERYONE: each claim counts the moment it lands. A peer's points count
  from the end of the round it was gained in, when its track becomes public; until then the viewer's own
  peers show on their own box as a grey lock and "+N" after the number (N the peer's face) (summed when several go to one
  track), and every other player's show as one short line each under the board, never on the boxes.

  Drawn to the Round 8 boards (docs/STYLE_GUIDE.md, "The Prologue"): a player is a shape and a name in a
  bordered piece. The board has no ↑↓ arrows of its own; the Rankings sheet's After board passes `marks`.
-->
<script lang="ts">
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import LockMark from '#lib/components/shared/LockMark.svelte';
	import RankMark from '#lib/components/plans/RankMark.svelte';
	import { markKey, type RankMarks } from '#lib/projectedRankings.js';
	import { moveName } from '#lib/rankingsSheet.js';
	import '#lib/components/shared/trackCode.css';
	import type { Player, PrologueScore, PrologueTrack, Ranking, RankingCategory } from '#lib/api/index.js';
	import { ANY_CODE, labelForTrack } from '#lib/prologue/choosing.js';
	import {
		POINT_TRACKS,
		boardNumber,
		dummyRanksForCount,
		openRanksForCount,
		tieGroups,
		type SealedPeer,
		type TieGroup,
		type TrackTotals,
	} from '#lib/prologue/points.js';
	import { tieSegments } from '#lib/prologue/tieLine.js';

	/** The Prologue's standing as it is now: every player's points, the order they rank in, and the peers
	 *  gained in the open round, whose track is still sealed. */
	export interface LiveBoard {
		ranked: Record<PrologueTrack, number[]>;
		points: Map<number, TrackTotals>;
		sealed: SealedPeer[];
		/** Everyone with at least one claim: a tie is only worth a line between players who have claimed,
		 *  since everyone is level at 100 before anyone has. */
		claimed: number[];
	}

	interface Props {
		players: Player[];
		/** The persisted rankings. A live board ranks without them. */
		rankings: Ranking[];
		currentPlayerID?: number | null;
		/** Whose eyes are on the screen, when that is not the player the screen is drawn as (a copy of the
		 *  first player still owed is drawn as them). A peer's sealed track is hidden information that only
		 *  its holder may see, so it follows the real viewer: the claimant, watching a copy, still sees
		 *  where their own pick went. Defaults to currentPlayerID. */
		viewerID?: number | null;
		/** The live standing (choosing). */
		live?: LiveBoard | null;
		/** What each player scored on each track when the rankings were written (the closing). */
		scores?: PrologueScore[] | null;
		// False when the caller already names the three tracks directly above the board and so IS the
		// header row — today only StandingStrip's collapsed micro-track cells sit on this board's grid.
		showTrackNames?: boolean;
		// The Rankings sheet's After board: who moves, as the plan page's rank marks, at the right edge of
		// their piece. Pass a Map (empty on the Now board) to leave room for the mark at the edge of EVERY
		// piece, so a piece is the same size whether or not it carries one and the board doesn't move when
		// the sheet flips between Now and After. Null (the default) draws no mark and reserves nothing.
		marks?: RankMarks | null;
	}

	let {
		players,
		rankings,
		currentPlayerID = null,
		viewerID = undefined,
		live = null,
		scores = null,
		showTrackNames = true,
		marks = null,
	}: Props = $props();

	const eyes = $derived(viewerID === undefined ? currentPlayerID : viewerID);

	const TRACKS: { id: PrologueTrack; label: string }[] = POINT_TRACKS.map((id) => ({ id, label: labelForTrack(id) }));

	/** The literal rank slots, 1–5 at every player count. Dummy tokens hold some of them
	 *  (reference_dummy_ranks), which is exactly why the gutter keeps drawing a numeral for a row
	 *  nobody occupies. */
	const RANKS = [1, 2, 3, 4, 5];

	type Projection = {
		slots: Map<number, number>; // player_id → slot (1..5)
		dummyRanks: number[];
	};
	type RankRow = { rank: number; playerID: number | null; isDummy: boolean };

	/** Where each player sits on a track: the live order dealt into the open slots, or the persisted rows. */
	function projectTrack(track: PrologueTrack): Projection {
		if (live) {
			const dummyRanks = dummyRanksForCount(players.length);
			const open = openRanksForCount(players.length);
			// eslint-disable-next-line svelte/prefer-svelte-reactivity -- local scratch built and returned inside a $derived/function, never mutated after it is read
			const slots = new Map<number, number>();
			live.ranked[track].forEach((pid, i) => {
				if (open[i] !== undefined) slots.set(pid, open[i]);
			});
			return { slots, dummyRanks };
		}
		const cat = track as RankingCategory;
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- local scratch built and returned inside a $derived/function, never mutated after it is read
		const slots = new Map<number, number>();
		const dummyRanks: number[] = [];
		for (const r of rankings.filter((x) => x.category === cat)) {
			if (r.player_id == null) dummyRanks.push(r.rank);
			else slots.set(r.player_id, r.rank);
		}
		return { slots, dummyRanks };
	}

	function rankRowsFor(p: Projection): RankRow[] {
		const dummies = new Set(p.dummyRanks);
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- local scratch built and returned inside a $derived/function, never mutated after it is read
		const byRank = new Map<number, number>();
		for (const [pid, slot] of p.slots) byRank.set(slot, pid);
		return RANKS.map((r) =>
			dummies.has(r)
				? { rank: r, playerID: null, isDummy: true }
				: { rank: r, playerID: byRank.get(r) ?? null, isDummy: false },
		);
	}

	/** A player's points on a track, or null when this board has no numbers (the plain ladder). */
	function pointsOf(pid: number, track: PrologueTrack): number | null {
		if (live) return live.points.get(pid)?.[track] ?? null;
		if (scores && scores.length > 0)
			return scores.find((s) => s.player_id === pid && s.track === track)?.points ?? null;
		return null;
	}

	const columns = $derived(TRACKS.map((t) => ({ t, rows: rankRowsFor(projectTrack(t.id)) })));

	/** Ranks the dummy token holds in EVERY column, and so a band across the whole board rather than a
	 *  per-column row. `dummyRanksForCount` doesn't vary by track, so in practice this is all of them. */
	const dummyBand = $derived(
		new Set(RANKS.filter((r) => columns.every((c) => c.rows.some((row) => row.rank === r && row.isDummy)))),
	);

	// ── Sealed peers ─────────────────────────────────────────────────────────

	/** The viewer's own peers gained this round that say where they serve, summed per track: the mark on
	 *  their own box. */
	const ownSealed = $derived.by(() => {
		const out: Partial<Record<PrologueTrack, number>> = {};
		for (const p of live?.sealed ?? []) {
			if (p.player_id === eyes && p.track) out[p.track] = (out[p.track] ?? 0) + p.points;
		}
		return out;
	});
	/** Every other sealed peer, one line each under the board: another player's, and the viewer's own where
	 *  the track isn't known to this screen (a copy of someone else's, drawn as them). */
	// A sealed peer worth nothing (a round-3 take at two players) is left out: "+0" would say nothing.
	const sealedLines = $derived((live?.sealed ?? []).filter((p) => p.points > 0 && !(p.player_id === eyes && p.track)));

	// ── Ties ─────────────────────────────────────────────────────────────────

	/** Who is level on a track, from the order the board draws and the numbers on it. */
	const ties = $derived.by<TieGroup[]>(() => {
		const order: Record<PrologueTrack, number[]> = { power: [], knowledge: [], esteem: [] };
		for (const c of columns) {
			order[c.t.id] = c.rows
				.filter((r) => r.playerID != null)
				.sort((a, b) => a.rank - b.rank)
				.map((r) => r.playerID as number);
		}
		// Live, the order between level players is whose last claim so far came first, so the line is as
		// true as the order. Before anyone has claimed everyone is level at 100, so the live board draws
		// it only between players who have (an unclaimed player sorts after every claimed one, so
		// dropping them keeps the claimed ones together).
		if (live) {
			const claimed = new Set(live.claimed);
			for (const t of POINT_TRACKS) order[t] = order[t].filter((id) => claimed.has(id));
		}
		const hasNumbers = POINT_TRACKS.some((t) => order[t].some((id) => pointsOf(id, t) != null));
		return hasNumbers ? tieGroups(order, (id, t) => pointsOf(id, t) ?? 0) : [];
	});
	const nameOf = (id: number) => players.find((p) => p.id === id)?.display_name ?? 'A player';
</script>

<div class="track-board">
	<div class="board-grid" class:headless={!showTrackNames}>
		<!-- The y-axis. One numeral per rank for the whole board, not one per
		     rank per track: rank 3 is the same slot in all three columns, and
		     three copies of it only ever agreed by coincidence. -->
		<div class="gutter" aria-hidden="true">
			{#if showTrackNames}
				<span class="gutter-head"></span>
			{/if}
			{#each RANKS as r (r)}
				<span class="rank-num" class:dummy={dummyBand.has(r)}>{r}</span>
			{/each}
		</div>

		{#each columns as c (c.t.id)}
			<!-- Named on the section, not only in the visible header: when the caller carries the header
			     row (showTrackNames=false) this is the only thing that tells a listener which track a
			     column is. -->
			<section class="column" aria-label={c.t.label}>
				{#if showTrackNames}
					<header class="col-head">
						<span class="col-label">{c.t.label}</span>
					</header>
				{/if}
				{#each c.rows as row (row.rank)}
					<div class="rank-row" data-track-row={row.playerID != null ? `${c.t.id}:${row.playerID}` : undefined}>
						<!-- The visible numeral lives in the gutter, which is one group
						     up front for a screen reader — so each row still carries its
						     own rank where the reading order needs it. -->
						<span class="sr-rank">rank {row.rank}{row.isDummy ? ', unclaimed' : ''}</span>
						{#if row.playerID != null}
							{@const pid = row.playerID}
							{@const move = marks?.get(markKey(c.t.id as RankingCategory, pid))}
							{@const pts = pointsOf(pid, c.t.id)}
							{@const sealedHere = pid === eyes ? (ownSealed[c.t.id] ?? 0) : 0}
							<div class="chip" class:marked={marks != null}>
								{#if move}
									<!-- Secondary ink, at the piece's right edge, out of the flow so
									     it moves nothing. Named by RankMark, never a bare arrow. -->
									<span class="move-mark">
										<RankMark
											mark={move.mark}
											shift={move.shift}
											label={moveName(nameOf(pid), move.mark, move.shift)}
										/>
									</span>
								{/if}
								<div class="chip-head">
									<span class="chip-name"><PlayerName {players} id={pid} label size={12} /></span>
								</div>
								{#if pts != null}
									<span class="chip-num" class:own={pid === currentPlayerID}>
										<span data-points={pts}>{boardNumber(pts)}</span>
										{#if sealedHere > 0}
											<span class="sealed-own" role="img" aria-label={`plus ${sealedHere} when the round ends`}>
												<LockMark /><span aria-hidden="true">+{sealedHere}</span>
											</span>
										{/if}
									</span>
								{/if}
							</div>
						{/if}
					</div>
				{/each}
			</section>
		{/each}
	</div>

	{#if sealedLines.length > 0 || ties.length > 0}
		<ul class="notes">
			{#each sealedLines as p (p.card_id)}
				<!-- Another player's peer: its points are known, its track is not. -->
				<li class="note sealed">
					<LockMark />
					<PlayerName {players} id={p.player_id} label />
					<span>+{p.points}</span>
					<span class="track-code">{ANY_CODE}</span>
					<span>when the round ends</span>
				</li>
			{/each}
			{#each ties as g (`${g.track}:${g.players.join(',')}`)}
				<!-- Names in running text wear the player's colour and no shape (PlayerName without `label`). -->
				<li class="note tie">
					{#each tieSegments(g, labelForTrack(g.track)) as seg, i (i)}{#if typeof seg === 'string'}{seg}{:else}<PlayerName
								{players}
								id={seg.player}
							/>{/if}{/each}
				</li>
			{/each}
		</ul>
	{/if}
</div>

<style>
	.track-board {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}

	/*
	 * One grid for the whole board, not three independent columns.
	 *
	 * Rank N has to sit at the same eye level in all three tracks — comparing
	 * positions across tracks IS what the board is for — and three flex
	 * columns with content-driven row heights only lined up by coincidence. The
	 * rows are the parent's tracks now and each column subgrids onto them, so
	 * alignment is structural rather than lucky.
	 *
	 * Nothing here may take padding or a border — a subgrid item's own padding
	 * shifts the tracks it inherited. Spacing lives on the rows.
	 *
	 * The two column metrics are custom properties so a
	 * caller that renders its own header row can sit its cells on the same grid —
	 * StandingStrip sets both and passes showTrackNames={false}.
	 */
	.board-grid {
		display: grid;
		grid-template-columns: var(--board-gutter, auto) repeat(3, minmax(0, 1fr));
		grid-template-rows: repeat(6, auto);
		column-gap: var(--board-col-gap, var(--space-2));
		row-gap: var(--space-1);
	}
	/* No header row to leave space for. */
	.board-grid.headless {
		grid-template-rows: repeat(5, auto);
	}
	.gutter,
	.column {
		display: grid;
		grid-row: 1 / -1;
		grid-template-rows: subgrid;
		min-width: 0;
	}
	.board-grid > :nth-child(1) {
		grid-column: 1;
	}
	.board-grid > :nth-child(2) {
		grid-column: 2;
	}
	.board-grid > :nth-child(3) {
		grid-column: 3;
	}
	.board-grid > :nth-child(4) {
		grid-column: 4;
	}

	/* The header row: small capitals over a hairline. The live track alone is
	   deep gold with a 2px gold underline; the rest are faint, and a settled one
	   carries a tick so "done" doesn't rest on colour alone. */
	.col-head {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: flex-end;
		padding-bottom: var(--space-1);
		border-bottom: 1px solid var(--color-border);
	}
	.col-label {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		color: var(--color-text-faint);
		font-size: var(--text-label);
		text-transform: uppercase;
		letter-spacing: 0.08em;
		white-space: nowrap;
	}
	/* A chart's y-axis tick, not a chip: the rank is the board's y-axis, centred
	   against its row. No ordinal suffix — rank slots are literal 1–5 with dummy
	   tokens in some of them, so "2nd" is a lie in a 2–3 player game. */
	.rank-num {
		display: flex;
		align-items: center;
		justify-content: flex-end;
		color: var(--color-text-faint);
		font-size: var(--text-label);
		font-variant-numeric: tabular-nums;
		line-height: 1;
	}
	.rank-num.dummy {
		color: var(--color-neutral);
	}

	/* A slot is a line with room for a piece. An empty one (or a dummy's) is just
	   the line: the numbering keeps its gaps, which is why 2-player boards read
	   "2, 4" with the dummies' ranks blank, so nothing is renumbered. */
	.rank-row {
		display: flex;
		align-items: stretch;
		min-height: 40px;
		min-width: 0;
		position: relative;
		border-bottom: 1px solid var(--color-border-quiet);
	}

	/* The visible rank numerals sit in one gutter up front, so this is what
	   keeps each row self-describing in the reading order. */
	.sr-rank {
		position: absolute;
		width: 1px;
		height: 1px;
		margin: 0;
		padding: 0;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}

	/* The player in a slot is a game piece, and keeps its box (a piece's warm
	   border, a piece's corner). */
	.chip {
		flex: 1;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: var(--space-1);
		min-width: 0;
		padding: var(--space-1) var(--space-2);
		background: var(--color-surface);
		border: 1px solid var(--color-border-piece);
		border-radius: var(--radius-piece);
	}
	/* The After board's arrow lives in a strip at the right edge (the 20px mark and
	   a 4px gap each side of it), on every piece of the board, so the name has the
	   same room whether or not its piece moves. */
	.chip {
		position: relative;
	}
	.chip.marked {
		padding-right: var(--space-5);
	}
	.move-mark {
		position: absolute;
		top: 50%;
		right: var(--space-1);
		display: inline-flex;
		transform: translateY(-50%);
	}
	.chip-head {
		display: flex;
		align-items: center;
		gap: var(--space-1);
		max-width: 100%;
	}
	/*
	 * Two lines, not one. The board is three columns wide at every viewport
	 * (deliberately — the tracks have to be comparable at a glance), so a name gets
	 * ~80px on a phone. overflow-wrap is doing the real work: player names are
	 * typically one unbroken word. The line-clamp keeps a pathological name from
	 * growing the row without bound.
	 */
	.chip-name {
		font-size: var(--text-label);
		line-height: 1.25;
		min-width: 0;
		overflow: hidden;
		overflow-wrap: anywhere;
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
	}
	.chip-name :global(.player-shape) {
		/* A name that wraps keeps the shape on its first line. */
		align-self: flex-start;
	}
	/* A player's number on the track: 14px in the secondary parchment, and the viewer's own in deep
	   gold, the colour of their square in Your standing's strip. */
	.chip-num {
		display: inline-flex;
		align-items: baseline;
		gap: var(--space-1);
		color: var(--color-text-secondary);
		font-size: var(--text-small);
		font-variant-numeric: tabular-nums;
		line-height: 1;
	}
	.chip-num.own {
		color: var(--color-text-gold);
	}
	/* The viewer's own peers gained this round: a grey lock and the points, after the number. */
	.sealed-own {
		display: inline-flex;
		align-items: baseline;
		gap: var(--space-1);
		color: var(--color-text-faint);
		font-size: var(--text-label);
	}
	/* The notes under the board: another player's sealed peers, one short line each, and who is
	   level. Never on the boxes: a mark on all three of a rival's boxes would read as all three
	   gaining it. */
	.notes {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		margin: 0;
		padding: 0;
		list-style: none;
		color: var(--color-text-secondary);
		font-size: var(--text-small);
		line-height: 1.5;
	}
	.note {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0 var(--space-1);
	}
	.note.sealed {
		color: var(--color-text-faint);
	}
	.note :global(.track-code) {
		font-size: inherit;
		letter-spacing: 0;
		font-weight: inherit;
	}
</style>
