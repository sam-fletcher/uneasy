<!-- TrackBoard.svelte
  Three-column board for the prologue's ranking and ordering stages, and (shown
  with showCards={false}) the final standings in the closing recap. All three
  tracks render side-by-side so changes to commitments are visible across every
  track at once. The live track's name wears a gold underline.

  What the board is FOR: the relative position of every player across the three
  tracks. Every ruling below falls out of that sentence: the shared rank gutter
  exists because cross-track comparison is the whole point, and the per-card
  weight bars stay because this is the only screen where card weight matters.

  Drawn to the Round 8 boards (docs/STYLE_GUIDE.md, "The Prologue"): a
  player is a shape and a name in a bordered piece; a player who put no cards on
  a track is "none" in small capitals; and while their order is being chosen the
  unranked players sit in a dashed outline at the rank they would take. The stage
  the board is in is said once, by the heading above it, so the columns carry no
  step word and no arrows.

  Takes the players and the rankings as data, and nothing else is needed to draw
  settled standings, so the end screen reuses it (cards, commitments and done
  flags default to none).

  See PROLOGUE_RANKING_UI_PLAN.md.
-->
<script lang="ts">
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import WeightMeter from '#lib/components/shared/WeightMeter.svelte';
	import RankMark from '#lib/components/plans/RankMark.svelte';
	import { markKey, type RankMarks } from '#lib/projectedRankings.js';
	import { moveName } from '#lib/rankingsSheet.js';
	import '#lib/components/shared/trackCode.css';
	import type {
		Player,
		PlayerCardRow,
		Ranking,
		CommittedHeart,
		TrackDone,
		PrologueTrack,
		RankingCategory,
	} from '#lib/api/index.js';
	import { computeTrackRanking, computeBrightHearts, computeFinalSlots, cardRank } from '#lib/prologue/refund.js';
	import { cardWeight, MAX_CARD_WEIGHT, trackCode } from '#lib/prologue/choosing.js';

	interface Props {
		players: Player[];
		rankings: Ranking[];
		cards?: PlayerCardRow[];
		committed?: CommittedHeart[];
		doneFlags?: TrackDone[];
		// null when no track is being resolved (choosing, the recap): no column
		// is highlighted. Set to the live track during declare/place.
		activeTrack?: PrologueTrack | null;
		currentPlayerID?: number | null;
		// Recap use (closing stage, end screen): rankings are persisted and cards
		// are spent, so the per-player card marks and the done-committing tick
		// (uniformly true post-resolution) are omitted. Only valid once all three
		// tracks are resolved: the "none" badge lives in the card row and
		// unresolved projections would lose it.
		showCards?: boolean;
		// False when the caller already names the three tracks directly above
		// the board and so IS the header row — today only StandingStrip, whose
		// micro-track cells sit on this board's grid.
		showTrackNames?: boolean;
		// The ordering step: the unranked players on `track`, in the order the
		// placer holds them right now, and the ranks they would take. They are
		// drawn in a dashed outline at that rank, so the board shows the order
		// the list below it is choosing.
		placing?: { track: PrologueTrack; order: number[]; ranks: number[] } | null;
		// The Rankings sheet's After board: who moves, as the plan page's rank
		// marks, at the right edge of their piece. Pass a Map (empty on the Now
		// board) to leave room for the mark at the edge of EVERY piece, so a
		// piece is the same size whether or not it carries one and the board
		// doesn't move when the sheet flips between Now and After. Null (the
		// default) draws no mark and reserves nothing.
		marks?: RankMarks | null;
	}

	let {
		players,
		rankings,
		cards = [],
		committed = [],
		doneFlags = [],
		activeTrack = null,
		currentPlayerID = null,
		showCards = true,
		showTrackNames = true,
		placing = null,
		marks = null,
	}: Props = $props();

	// `cardSuit` is a data key now, not a picture: suits are retired from the
	// game UI (adr/PROLOGUE_UX_ROUND2_PLAN.md, decision 1). The letter survives
	// only because it is how the API spells the card rows this column filters.
	const TRACKS: { id: PrologueTrack; label: string; cardSuit: 'C' | 'D' | 'S' }[] = [
		{ id: 'power', label: 'Power', cardSuit: 'C' },
		{ id: 'knowledge', label: 'Knowledge', cardSuit: 'D' },
		{ id: 'esteem', label: 'Esteem', cardSuit: 'S' },
	];

	/** The literal rank slots, 1–5 at every player count. Dummy tokens hold
	 *  some of them (reference_dummy_ranks), which is exactly why the gutter
	 *  keeps drawing a numeral for a row nobody occupies. */
	const RANKS = [1, 2, 3, 4, 5];

	function trackToCategory(t: PrologueTrack): RankingCategory {
		return t as RankingCategory;
	}

	const allPlayerIDs = $derived(players.map((p) => p.id));

	// Per-track projection: which players land in which rank slots.
	// Set-asides (zero count) are folded inline at their default slot
	// positions (player_id ascending) — only the top-ranked player can
	// reorder them, and only in the dedicated ordering step.
	type Projection = {
		slots: Map<number, number>; // player_id → slot (1..5)
		dummyRanks: number[];
		setAsideIDs: Set<number>; // players whose count on this track is zero
		resolved: boolean;
		tentative: Set<number>; // players whose order is still being chosen
	};

	type RankRow = {
		rank: number;
		playerID: number | null;
		isDummy: boolean;
		isSetAside: boolean;
		isTentative: boolean;
	};

	function projectTrack(track: PrologueTrack): Projection {
		const cat = trackToCategory(track);
		const persisted = rankings.filter((r) => r.category === cat);
		if (persisted.length > 0) {
			const sorted = [...persisted].sort((a, b) => a.rank - b.rank);
			// eslint-disable-next-line svelte/prefer-svelte-reactivity -- local scratch built and returned inside a $derived/function, never mutated after it is read
			const slots = new Map<number, number>();
			const dummyRanks: number[] = [];
			for (const r of sorted) {
				if (r.player_id == null) dummyRanks.push(r.rank);
				else slots.set(r.player_id, r.rank);
			}
			// The ordering step runs with the top player (and the dummies) already
			// written to the track, so the board is persisted but not settled: the
			// unranked players are laid over it at the ranks the placer would give.
			// eslint-disable-next-line svelte/prefer-svelte-reactivity -- local scratch built and returned inside a $derived/function, never mutated after it is read
			const tentative = new Set<number>();
			const live = placing != null && placing.track === track;
			if (live) {
				placing.order.forEach((pid, i) => {
					const rank = placing.ranks[i];
					if (rank != null) {
						slots.set(pid, rank);
						tentative.add(pid);
					}
				});
			}
			return { slots, dummyRanks, setAsideIDs: new Set(), resolved: !live, tentative };
		}
		const slots = computeFinalSlots(track, allPlayerIDs, cards, committed);
		const r = computeTrackRanking(track, allPlayerIDs, cards, committed);
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- local scratch built and returned inside a $derived/function, never mutated after it is read
		const tentative = new Set<number>();
		if (placing && placing.track === track) {
			// The placer's order wins over the default slots for exactly the
			// players it holds; the ranks are the open ones, ascending.
			placing.order.forEach((pid, i) => {
				const rank = placing.ranks[i];
				if (rank != null) {
					slots.set(pid, rank);
					tentative.add(pid);
				}
			});
		}
		return {
			slots,
			dummyRanks: dummyRanksForCount(players.length),
			setAsideIDs: new Set(r.setAside),
			resolved: false,
			tentative,
		};
	}

	function dummyRanksForCount(n: number): number[] {
		switch (n) {
			case 4:
				return [3];
			case 3:
				return [1, 5];
			case 2:
				return [1, 3, 5];
			default:
				return [];
		}
	}

	function rankRowsFor(p: Projection): RankRow[] {
		const dummies = new Set(p.dummyRanks);
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- local scratch built and returned inside a $derived/function, never mutated after it is read
		const byRank = new Map<number, number>();
		for (const [pid, slot] of p.slots) byRank.set(slot, pid);
		const rows: RankRow[] = [];
		for (const r of RANKS) {
			if (dummies.has(r)) {
				rows.push({ rank: r, playerID: null, isDummy: true, isSetAside: false, isTentative: false });
				continue;
			}
			const pid = byRank.get(r) ?? null;
			rows.push({
				rank: r,
				playerID: pid,
				isDummy: false,
				isSetAside: pid != null && p.setAsideIDs.has(pid),
				isTentative: pid != null && p.tentative.has(pid),
			});
		}
		return rows;
	}

	function brightForTrack(track: PrologueTrack): Map<number, Set<number>> {
		return computeBrightHearts(track, allPlayerIDs, cards, committed);
	}

	function doneSetForTrack(track: PrologueTrack): Set<number> {
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- local scratch built and returned inside a $derived/function, never mutated after it is read
		const s = new Set<number>();
		for (const d of doneFlags) {
			if (d.track === track && d.done) s.add(d.player_id);
		}
		return s;
	}

	// Everything one column needs, computed once. The gutter has to agree with
	// all three (see dummyBand), so the projections can't stay inline in the
	// markup.
	const columns = $derived(
		TRACKS.map((t) => {
			const p = projectTrack(t.id);
			return {
				t,
				rows: rankRowsFor(p),
				// Persisted rankings exist ⇒ this track has been resolved and can
				// no longer move. Read off the same projection the rows come from,
				// so a tick can never appear over a column that is still a forecast.
				settled: p.resolved,
				bright: brightForTrack(t.id),
				doneSet: doneSetForTrack(t.id),
			};
		}),
	);

	/** Ranks the dummy token holds in EVERY column, and so a band across the
	 *  whole board rather than a per-column row. `dummyRanksForCount` doesn't
	 *  vary by track, so in practice this is all of them — the intersection is
	 *  what keeps the gutter honest if a persisted ranking ever disagrees. */
	const dummyBand = $derived(
		new Set(RANKS.filter((r) => columns.every((c) => c.rows.some((row) => row.rank === r && row.isDummy)))),
	);

	/** Whether the header row does its stage-tracker job: only while a track is
	 *  live. The recap and the end screen draw three plain column headings. */
	const tracking = $derived(activeTrack !== null);

	// Heaviest first, which is now literally what the reader sees: the marks
	// descend, and that descending walk IS the tie-break (rankFromContributions
	// compares the two players' lists position by position).
	function trackCardsForPlayer(pid: number, suit: string): PlayerCardRow[] {
		return cards
			.filter((c) => c.player_id === pid && c.card_suit === suit)
			.sort((a, b) => cardRank(b.card_value) - cardRank(a.card_value));
	}

	/** Wilds this player has spent on this track. (The API still calls them
	 *  hearts — the deck is the server's storage format; the UI stopped
	 *  showing it.) */
	function committedWildsForPlayer(pid: number, track: PrologueTrack): CommittedHeart[] {
		return committed
			.filter((h) => h.player_id === pid && h.track === track)
			.sort((a, b) => cardRank(b.value) - cardRank(a.value));
	}

	/**
	 * Wilds nobody has assigned to a track yet, one entry per player, each with
	 * the actual cards so their weights show.
	 *
	 * An unspent wild can't be drawn as a mark inside a column: it will land on
	 * exactly one track and which one isn't known yet, so a ghost in all three
	 * would overstate it threefold. It is one fact per player, not one per
	 * player per track — hence its own line under the board.
	 *
	 * Every player, not just the viewer. It is public data (every client already
	 * computes the same projection from the same rows), and "how many can the
	 * other players still play against me, and how heavy are they" is the whole
	 * reason to over- or under-commit.
	 */
	const unspentWilds = $derived.by(() => {
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- local scratch built and returned inside a $derived/function, never mutated after it is read
		const spent = new Set<number>();
		for (const h of committed) spent.add(h.card_id);
		const out: { id: number; mine: boolean; values: string[] }[] = [];
		for (const p of players) {
			const held = cards
				.filter((c) => c.player_id === p.id && c.card_suit === 'H' && !spent.has(c.id))
				.sort((a, b) => cardRank(b.card_value) - cardRank(a.card_value));
			if (held.length > 0) {
				out.push({ id: p.id, mine: p.id === currentPlayerID, values: held.map((c) => c.card_value) });
			}
		}
		// The viewer first: the line's first job is still "you have one to place".
		return out.sort((a, b) => Number(b.mine) - Number(a.mine));
	});

	// Everywhere the board shows live cards — choosing, declare and place. Not
	// the closing recap, which passes showCards={false}: by then every wild is
	// either spent or gone.
	const showUnspent = $derived(showCards && unspentWilds.length > 0);

	function unspentLabel(u: { id: number; mine: boolean; values: string[] }): string {
		const who = u.mine ? 'you' : (players.find((p) => p.id === u.id)?.display_name ?? '?');
		const n = u.values.length;
		return `${who}: ${n} any-track ${n === 1 ? 'card' : 'cards'}, ${n === 1 ? 'weight' : 'weights'} ${u.values
			.map((v) => cardWeight(v))
			.join(', ')} of ${MAX_CARD_WEIGHT}`;
	}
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
			{@const isActive = activeTrack === c.t.id}
			<!-- Named on the section, not only in the visible header: when the
			     caller carries the header row (showTrackNames=false) this is the
			     only thing that tells a listener which track a column is. -->
			{@const settledHere = tracking && c.settled && !isActive}
			<section
				class="column"
				class:active={isActive}
				class:settled={settledHere}
				aria-label={!tracking
					? c.t.label
					: settledHere
						? `${c.t.label}, settled`
						: isActive
							? `${c.t.label}, in progress now`
							: `${c.t.label}, not started`}
			>
				{#if showTrackNames}
					<!-- The header row names the track and, by its gold underline,
					     the one that is live. Nothing else: which stage it is in is
					     the heading's job. -->
					<header class="col-head">
						<span class="col-label">
							{#if settledHere}
								<svg class="tick" viewBox="0 0 24 24" width="12" height="12" aria-hidden="true">
									<path d="M5 12.5l4.5 4.5L19 7.5" />
								</svg>
							{/if}
							{c.t.label}
						</span>
					</header>
				{/if}
				{#each c.rows as row (row.rank)}
					<!-- Addressed so PrologueView can flash the viewer's own row when a
					     commitment moves them. -->
					<div class="rank-row" data-track-row={row.playerID != null ? `${c.t.id}:${row.playerID}` : undefined}>
						<!-- The visible numeral lives in the gutter, which is one group
						     up front for a screen reader — so each row still carries its
						     own rank where the reading order needs it. -->
						<span class="sr-rank">rank {row.rank}{row.isDummy ? ', unclaimed' : ''}</span>
						{#if row.playerID != null}
							{@const pid = row.playerID}
							{@const move = marks?.get(markKey(c.t.id as RankingCategory, pid))}
							<div class="chip" class:tentative={row.isTentative} class:marked={marks != null}>
								{#if move}
									<!-- Secondary ink, at the piece's right edge, out of the flow so
									     it moves nothing. Named by RankMark, never a bare arrow. -->
									<span class="move-mark">
										<RankMark
											mark={move.mark}
											shift={move.shift}
											label={moveName(
												players.find((p) => p.id === pid)?.display_name ?? 'A player',
												move.mark,
												move.shift,
											)}
										/>
									</span>
								{/if}
								<div class="chip-head">
									<span class="chip-name"><PlayerName {players} id={pid} label size={12} /></span>
									{#if showCards && c.doneSet.has(pid)}
										<!-- A tick, not a green dot: a bare coloured dot on a name
										     reads as a status light. Labelled, because nothing else
										     in the row says this player has finished. -->
										<svg class="tick done-tick" viewBox="0 0 24 24" width="12" height="12" role="img" aria-label="done">
											<path d="M5 12.5l4.5 4.5L19 7.5" />
										</svg>
									{/if}
								</div>
								{#if showCards}
									<!-- One mark per card on this track. The mark is the countable
									     unit — how many marks a player has IS their position on this
									     track — and the weight inside it breaks a tie between two
									     equal counts. -->
									<div class="chip-cards">
										{#each trackCardsForPlayer(pid, c.t.cardSuit) as card (card.id)}
											<span class="mark">
												<WeightMeter value={card.card_value} compact />
											</span>
										{/each}
										<!-- This mark carries no visible text, so the aria-label is
										     its only label, and it says "any-track card" in plain
										     language rather than the three letters. -->
										{#each committedWildsForPlayer(pid, c.t.id) as h (h.card_id)}
											{@const doingWork = c.bright.get(pid)?.has(h.card_id) ?? false}
											<span
												class="mark wild"
												class:inert={!doingWork}
												role="img"
												aria-label={`any-track card, weight ${cardWeight(h.value)} of ${MAX_CARD_WEIGHT}, ${
													doingWork ? 'doing work' : 'wasted — would be refunded'
												}`}
												title={doingWork ? 'doing work' : 'wasted (would be refunded)'}
											>
												<WeightMeter value={h.value} compact describe={false} />
											</span>
										{/each}
										<!-- No second condition: `setAside` means zero cards on this
										     track *including* committed wilds (refund.ts), so a
										     "none" row can never also be showing a wild mark. An unranked
										     player being ordered is "none" by definition, so the badge stays
										     on their dashed outline too: it says they put no cards on the
										     track, which is why they are being ordered. -->
										{#if row.isSetAside || row.isTentative}
											<span class="none-word" title="Zero cards on this track">none</span>
										{/if}
									</div>
								{/if}
							</div>
						{/if}
					</div>
				{/each}
			</section>
		{/each}
	</div>

	{#if showUnspent}
		<!-- The read-only live view of everyone's remaining ANY cards. Lands
		     under the board rather than in it for the reason in unspentWilds —
		     one fact per player, and no column can honestly claim it yet.
		     Includes the viewer's own cards deliberately: comparison is the whole
		     job, and "mine is heavier than theirs" is unreadable if mine is the
		     one missing. -->
		<p class="unspent">
			Unspent <span class="track-code" aria-hidden="true">{trackCode('H')}</span><span class="sr-only">
				any-track
			</span>:
			{#each unspentWilds as u, i (u.id)}
				{#if i > 0}<span class="dot-sep" aria-hidden="true">·</span>{/if}
				<span class="unspent-who" role="img" aria-label={unspentLabel(u)}>
					{#if u.mine}you{:else}<PlayerName {players} id={u.id} />{/if}
					{#each u.values as v, vi (vi)}
						<WeightMeter value={v} compact describe={false} />
					{/each}
				</span>
			{/each}
		</p>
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
	 * The two column metrics are custom properties (the WeightMeter idiom) so a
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
	.column.active .col-head {
		border-bottom: 2px solid var(--color-accent);
	}
	.column.active .col-label {
		color: var(--color-text-gold);
	}
	.tick {
		fill: none;
		stroke: var(--color-success);
		stroke-width: 2.5;
		stroke-linecap: round;
		stroke-linejoin: round;
		flex: none;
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
		color: var(--color-neutral); /* copy-keeps: name */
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
	.sr-rank,
	.sr-only {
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
	   border, a piece's corner). While the order is still being chosen it is a
	   dashed outline with no fill: it is where they would stand, not where they
	   do. */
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
	.chip.tentative {
		background: transparent;
		border-style: dashed;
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
	.done-tick {
		align-self: flex-start;
	}

	/* 6px between marks against 2px between the bars inside one: the marks group by
	   proximity, which is what lets frames come off. */
	.chip-cards {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: var(--space-1) var(--space-2);
		align-items: center;
	}

	/* One card, one mark — bare. Deep-gold bars are a track card, locked in before
	   this phase and the stronger of the two kinds: at equal weight the track card
	   beats the ANY (rankFromContributions sorts non-heart before heart at a tie),
	   and the colour says so. */
	.mark {
		display: inline-flex;
		align-items: center;
		flex: none;
		--weight-seg-on: var(--color-accent);
	}
	/* Not a track card but a wild spent on this track. It keeps a dashed frame (a
	   mark has no word to read, unlike a code on a tile) and secondary-ink bars,
	   which also say "loses the tie". */
	.mark.wild {
		padding: 0 var(--space-1);
		border: 1px dashed var(--color-border-control);
		border-radius: var(--radius-piece);
		--weight-seg-on: var(--color-text-secondary);
	}
	/* This wild does no work: it is committed here but the track would rank the
	   same without it, so resolution refunds it. Dimmed only: a line through four
	   3px bars read as damage to the bars rather than a verdict on the card. */
	.mark.inert {
		opacity: 0.45;
	}

	/* "None": this player put no cards on the track. A small-capitals word, not a
	   badge. */
	.none-word {
		color: var(--color-text-faint);
		font-size: var(--text-label);
		letter-spacing: 0.08em;
		text-transform: uppercase;
		line-height: 1;
	}

	/* Everyone's remaining ANY cards, as one line: the weights are the point (they
	   are the tie-break), so each player's bars sit beside their name. */
	.unspent {
		margin: 0;
		color: var(--color-text-secondary);
		font-size: var(--text-small);
		line-height: 1.5;
	}
	.unspent .track-code {
		font-size: inherit;
		letter-spacing: 0;
		font-weight: inherit;
	}
	.unspent-who {
		display: inline-flex;
		align-items: center;
		flex-wrap: wrap;
		gap: var(--space-1) var(--space-2);
		vertical-align: bottom;
	}
	.dot-sep {
		margin: 0 var(--space-1);
	}
</style>
