<!-- TrackBoard.svelte
  Three-column board for the prologue's ranking stages, and (shown
  with showCards={false}) the final standings in the closing recap. All three
  tracks render side-by-side so changes to commitments are visible across every
  track at once. The live track's name wears a gold underline.

  What the board is FOR: the relative position of every player across the three
  tracks. Every ruling below falls out of that sentence: the shared rank gutter
  exists because cross-track comparison is the whole point. A card is a name,
  never a rank, so a player's position on a track is how many marks they have on
  it: one per card of the track's suit they hold, one per ANY rank they placed
  there. There are no card weights; ties are broken automatically (the ladder in
  refund.ts) and nothing on the board names a rung.

  Drawn to the Round 8 boards (docs/STYLE_GUIDE.md, "The Prologue"): a
  player is a shape and a name in a bordered piece, and a player with nothing on
  a track is "none" in small capitals (tied at zero with the others, and placed
  among them by the ladder). The stage the board is in is said once, by the
  heading above it, so the columns carry no step word and no arrows.

  Takes the players and the rankings as data, and nothing else is needed to draw
  settled standings, so the end screen reuses it (cards, commitments and done
  flags default to none).

  See PROLOGUE_RANKING_UI_PLAN.md.
-->
<script lang="ts">
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import RankMark from '#lib/components/plans/RankMark.svelte';
	import { markKey, type RankMarks } from '#lib/projectedRankings.js';
	import { moveName } from '#lib/rankingsSheet.js';
	import '#lib/components/shared/trackCode.css';
	import type {
		Asset,
		Player,
		PlayerCardRow,
		PrologueClaim,
		PrologueSlotAnyRow,
		Ranking,
		CommittedHeart,
		TrackDone,
		PrologueTrack,
		RankingCategory,
	} from '#lib/api/index.js';
	import { computeBrightHearts, computeFinalSlots, rankKey, type RankingFacts } from '#lib/prologue/refund.js';
	import { trackCode } from '#lib/prologue/choosing.js';

	interface Props {
		players: Player[];
		rankings: Ranking[];
		cards?: PlayerCardRow[];
		/** Every claim: where a card's claim sits decides the last tie (refund.ts). */
		claims?: PrologueClaim[];
		/** Every asset: the ladder counts them (refund.ts). */
		assets?: Asset[];
		/** The ranks that came with no asset, to count each player's unspent ANY ranks. */
		slotAnys?: PrologueSlotAnyRow[];
		committed?: CommittedHeart[];
		doneFlags?: TrackDone[];
		// null when no track is being resolved (choosing, the recap): no column
		// is highlighted. Set to the live track during declare.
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
		claims = [],
		assets = [],
		slotAnys = [],
		committed = [],
		doneFlags = [],
		activeTrack = null,
		currentPlayerID = null,
		showCards = true,
		showTrackNames = true,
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
	/** What the ranking reads besides the placed ranks (refund.ts). */
	const facts = $derived<RankingFacts>({ playerIDs: allPlayerIDs, cards, claims, assets, slotAnys });

	// Per-track projection: which players land in which rank slots. Players with nothing on
	// a track are tied at zero and placed among the others by the ladder (refund.ts), so
	// every player has a slot.
	type Projection = {
		slots: Map<number, number>; // player_id → slot (1..5)
		dummyRanks: number[];
		resolved: boolean;
	};

	type RankRow = {
		rank: number;
		playerID: number | null;
		isDummy: boolean;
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
			return { slots, dummyRanks, resolved: true };
		}
		return {
			slots: computeFinalSlots(track, facts, committed),
			dummyRanks: dummyRanksForCount(players.length),
			resolved: false,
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
				rows.push({ rank: r, playerID: null, isDummy: true });
				continue;
			}
			rows.push({ rank: r, playerID: byRank.get(r) ?? null, isDummy: false });
		}
		return rows;
	}

	function brightForTrack(track: PrologueTrack): Map<number, Set<number>> {
		return computeBrightHearts(track, facts, committed);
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

	/** How many cards of this suit the player holds: one mark each. */
	function trackCardCount(pid: number, suit: string): number {
		return cards.filter((c) => c.player_id === pid && c.card_suit === suit).length;
	}

	/** ANY ranks this player has put on this track, whichever kind (a heart, or a rank that came
	 *  with no asset). Their order is the id's, so the marks never shuffle. */
	function committedAnysForPlayer(pid: number, track: PrologueTrack): CommittedHeart[] {
		return committed
			.filter((h) => h.player_id === pid && h.track === track)
			.sort((a, b) => Number(a.slot) - Number(b.slot) || a.card_id - b.card_id);
	}

	/**
	 * ANY ranks nobody has assigned to a track yet, a count per player.
	 *
	 * An unspent rank can't be drawn as a mark inside a column: it will land on exactly one
	 * track and which one isn't known yet, so a ghost in all three would overstate it
	 * threefold. It is one fact per player, not one per player per track — hence its own line
	 * under the board.
	 *
	 * Every player, not just the viewer. It is public data (every client already computes the
	 * same projection from the same rows), and "how many can the other players still play
	 * against me" is the whole reason to over- or under-commit.
	 */
	const unspentAnys = $derived.by(() => {
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- local scratch built and returned inside a $derived/function, never mutated after it is read
		const spent = new Set<number>();
		for (const h of committed) spent.add(rankKey(h));
		const out: { id: number; mine: boolean; count: number }[] = [];
		for (const p of players) {
			const hearts = cards.filter(
				(c) => c.player_id === p.id && c.card_suit === 'H' && !spent.has(rankKey({ card_id: c.id, slot: false })),
			).length;
			const slots = slotAnys.filter(
				(s) => s.player_id === p.id && !spent.has(rankKey({ card_id: s.id, slot: true })),
			).length;
			if (hearts + slots > 0) out.push({ id: p.id, mine: p.id === currentPlayerID, count: hearts + slots });
		}
		// The viewer first: the line's first job is still "you have one to place".
		return out.sort((a, b) => Number(b.mine) - Number(a.mine));
	});

	// Everywhere the board shows live cards — choosing and declare. Not the closing recap,
	// which passes showCards={false}: by then every ANY rank is either spent or gone.
	const showUnspent = $derived(showCards && unspentAnys.length > 0);

	function unspentLabel(u: { id: number; mine: boolean; count: number }): string {
		const who = u.mine ? 'you' : (players.find((p) => p.id === u.id)?.display_name ?? '?');
		return `${who}: ${u.count} unplaced ANY ${u.count === 1 ? 'rank' : 'ranks'}`;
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
							<div class="chip" class:marked={marks != null}>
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
									{@const natural = trackCardCount(pid, c.t.cardSuit)}
									{@const placed = committedAnysForPlayer(pid, c.t.id)}
									<!-- One mark per rank on this track. The mark is the countable
									     unit: how many marks a player has IS their position on this
									     track (equal counts are broken automatically, and nothing here
									     says how). A solid mark is a card of the track's suit; a dashed
									     one is an ANY rank placed here. -->
									<div class="chip-cards">
										{#each { length: natural } as _, i (i)}
											<span class="mark" role="img" aria-label="card on this track"><span class="bead"></span></span>
										{/each}
										<!-- A placed ANY rank carries no visible text, so the aria-label is
										     its only label, and it says "ANY rank" in plain language rather
										     than the three letters. -->
										{#each placed as h (rankKey(h))}
											{@const doingWork = c.bright.get(pid)?.has(rankKey(h)) ?? false}
											<span
												class="mark wild"
												class:inert={!doingWork}
												role="img"
												aria-label={`ANY rank, ${doingWork ? 'doing work' : 'wasted — would be refunded'}`}
												title={doingWork ? 'doing work' : 'wasted (would be refunded)'}
											>
												<span class="bead"></span>
											</span>
										{/each}
										<!-- "none": nothing of this player's is on the track. They are tied
										     at zero with any others who have nothing, and the ladder places
										     them. -->
										{#if natural + placed.length === 0}
											<span class="none-word" title="Nothing on this track">none</span>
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
		<!-- The read-only live view of everyone's remaining ANY ranks. Lands under the board
		     rather than in it for the reason in unspentAnys: one fact per player, and no column
		     can honestly claim it yet. Includes the viewer's own deliberately: comparison is the
		     whole job. -->
		<p class="unspent">
			Unplaced <span class="track-code" aria-hidden="true">{trackCode('H')}</span><span class="sr-only"> ANY </span>:
			{#each unspentAnys as u, i (u.id)}
				{#if i > 0}<span class="dot-sep" aria-hidden="true">·</span>{/if}
				<span class="unspent-who" role="img" aria-label={unspentLabel(u)}>
					{#if u.mine}you{:else}<PlayerName {players} id={u.id} />{/if}
					{#each { length: u.count } as _, vi (vi)}
						<span class="mark wild"><span class="bead"></span></span>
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
	.done-tick {
		align-self: flex-start;
	}

	/* Marks sit 6px apart, grouped by proximity. */
	.chip-cards {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: var(--space-1) var(--space-2);
		align-items: center;
	}

	/* One rank, one mark: a bead. Solid deep gold is a card of the track's suit, locked in
	   before this phase and the stronger kind: ANY ranks lose ties to it (the ladder), and the
	   colour says so. */
	.mark {
		display: inline-flex;
		align-items: center;
		flex: none;
		--mark-ink: var(--color-accent);
	}
	.bead {
		display: block;
		width: 12px;
		height: 8px;
		border-radius: calc(var(--radius-piece) / 2);
		background: var(--mark-ink);
	}
	/* Not a card but an ANY rank placed on this track. It keeps a dashed frame (a mark has
	   no word to read, unlike a code on a tile) and secondary ink, which also says "loses the
	   tie". */
	.mark.wild {
		padding: 0 var(--space-1);
		border: 1px dashed var(--color-border-control);
		border-radius: var(--radius-piece);
		--mark-ink: var(--color-text-secondary);
	}
	/* This ANY rank does no work: it is placed here but the track would rank the same without
	   it, so resolution refunds it. Dimmed only. */
	.mark.inert {
		opacity: 0.45;
	}

	/* "None": this player has nothing on the track. A small-capitals word, not a
	   badge. */
	.none-word {
		color: var(--color-text-faint);
		font-size: var(--text-label);
		letter-spacing: 0.08em;
		text-transform: uppercase;
		line-height: 1;
	}

	/* Everyone's remaining ANY ranks, as one line: a mark per rank beside each name. */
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
