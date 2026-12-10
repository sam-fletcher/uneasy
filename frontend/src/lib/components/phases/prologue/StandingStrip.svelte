<!-- StandingStrip.svelte
  "Your standing": where the viewer stands on each of the three tracks, as the
  subtitle of a disclosure row, with the full TrackBoard one tap away.

  The tiles and the ranking used to be strangers: a tile said `K♣ K♦`, and the
  board that showed the consequence was ~600px down (adr/PROLOGUE_UX_ROUND2_PLAN.md,
  Motivation). The projection was already live — this puts a readable slice of it
  where the choice is being made.

  A DISCLOSURE ROW, like every other (tapRow.css), drawn to the Round 8 board
  "Your standing", option D (the owner's idea): the rankings' log mark (the
  podium) in secondary, "Your standing" in main text, and under it POW, KNO and
  EST, each with five small squares and the viewer's rank filled in deep gold. One
  line at 375px. The strip is the row's subtitle, so the standing you watch shift
  as tiles are taken is on screen when the row is shut, and the closing line sits
  under the whole row while it is shut and under the board when it is open.

  THE ANY COUNT. The row title also says how many ANY the viewer still has to
  spend, "ANY ×3" (hearts and no-asset ones counted together; gone at 0), and the
  open row says in one sentence what they do. Each is drawn as what it is, a heart
  with its Peer icon and a no-asset one with the short dash. The styled code is
  the unit: it takes no article and no plural "s", is never called a rank or a
  card, and never "wild". "Rank" means only a position on a track (owner,
  2026-12-10; DECISIONS, "Simultaneous Prologue rounds").

  No ordinals. Rank slots are literal 1–5 with dummy tokens occupying some of
  them, so "2nd" is a lie in a 2–3 player game where rank 2 IS the top
  (reference_dummy_ranks). A position on the real track can't be.
-->
<script lang="ts">
	import TrackBoard from './TrackBoard.svelte';
	import RowMark from '#lib/components/shared/RowMark.svelte';
	import LogMark from '#lib/components/LogMark.svelte';
	import AssetTypeIcon from '#lib/components/AssetTypeIcon.svelte';
	import NoAssetGlyph from '#lib/components/NoAssetGlyph.svelte';
	import '#lib/components/shared/tapRow.css';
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
	} from '#lib/api/index.js';
	import { computeFinalSlots, openRanksForCount, rankKey, type RankingFacts } from '#lib/prologue/refund.js';
	import { ANY_CODE, trackCode } from '#lib/prologue/choosing.js';

	interface Props {
		players: Player[];
		cards: PlayerCardRow[];
		claims: PrologueClaim[];
		/** Every asset: the ladder counts them (refund.ts). */
		assets: Asset[];
		slotAnys: PrologueSlotAnyRow[];
		rankings: Ranking[];
		committed: CommittedHeart[];
		doneFlags: TrackDone[];
		currentPlayerID: number | null;
		/** Draw the row open. The table never passes it; it lets a test render the open row on the
		 *  server, where no tap can open it. */
		initialOpen?: boolean;
	}

	let {
		players,
		cards,
		claims,
		assets,
		slotAnys,
		rankings,
		committed,
		doneFlags,
		currentPlayerID,
		initialOpen = false,
	}: Props = $props();

	// The track names are codes in the strip (POW, KNO, EST: the same letters the
	// tiles use), and words in the open board's header.
	const TRACKS: { id: PrologueTrack; suit: string; label: string }[] = [
		{ id: 'power', suit: 'C', label: 'Power' },
		{ id: 'knowledge', suit: 'D', label: 'Knowledge' },
		{ id: 'esteem', suit: 'S', label: 'Esteem' },
	];

	let boardOpen = $state(initialOpen);

	const allPlayerIDs = $derived(players.map((p) => p.id));
	const facts = $derived<RankingFacts>({ playerIDs: allPlayerIDs, cards, claims, assets, slotAnys });

	/** The viewer's ANY still unplaced: the hearts they hold and the ranks that came with no asset,
	 *  less any put on a track. Once a track has taken a rank it is spent, so the count (and the sentence
	 *  about what the ranks do) goes down with them and is gone at zero. */
	const placedKeys = $derived(new Set(committed.map((h) => rankKey(h))));
	const myHearts = $derived(
		cards.filter((c) => c.player_id === currentPlayerID && c.card_suit === 'H' && !placedKeys.has(c.id)).length,
	);
	const myNoAsset = $derived(slotAnys.filter((s) => s.player_id === currentPlayerID && !placedKeys.has(-s.id)).length);
	const anyCount = $derived(myHearts + myNoAsset);

	/** Which of the five slots hold dummy tokens, derived from the open ranks
	 *  rather than restating the per-count table — one switch, in refund.ts,
	 *  next to the projection that has to agree with it. */
	const dummyRanks = $derived.by(() => {
		const open = new Set(openRanksForCount(players.length));
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- local scratch built and returned inside a $derived/function, never mutated after it is read
		const out = new Set<number>();
		for (let r = 1; r <= 5; r++) if (!open.has(r)) out.add(r);
		return out;
	});

	type SlotKind = 'you' | 'other' | 'dummy' | 'empty';

	/**
	 * The literal 1–5 track for one category. Projected from the live
	 * commitment state (`computeFinalSlots`), which is what the TrackBoard
	 * below draws too, so the strip and the board can never disagree.
	 */
	function slotsFor(track: PrologueTrack): SlotKind[] {
		const projected = computeFinalSlots(track, facts, committed);
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- local scratch built and returned inside a $derived/function, never mutated after it is read
		const occupied = new Set<number>();
		let mine: number | null = null;
		for (const [pid, slot] of projected) {
			occupied.add(slot);
			if (pid === currentPlayerID) mine = slot;
		}
		const out: SlotKind[] = [];
		for (let r = 1; r <= 5; r++) {
			if (dummyRanks.has(r)) out.push('dummy');
			else if (r === mine) out.push('you');
			else if (occupied.has(r)) out.push('other');
			else out.push('empty');
		}
		return out;
	}
</script>

<section class="standing disclosure" class:has-body={boardOpen}>
	<!-- The whole row is the control, as on the page's other disclosures. -->
	<button
		type="button"
		class="tap-row standing-head"
		aria-expanded={boardOpen}
		aria-controls={boardOpen ? 'standing-board' : undefined}
		onclick={() => (boardOpen = !boardOpen)}
	>
		<span class="standing-glyph" aria-hidden="true"><LogMark family="ranking" /></span>
		<span class="standing-text">
			<span class="standing-label">
				Your standing
				{#if anyCount > 0}
					<!-- The count is the title's, so it is on screen while the row is shut. -->
					<span class="any-count">· <span class="track-code">{ANY_CODE}</span> ×{anyCount}</span>
				{/if}
			</span>
			<span class="standing-row">
				{#each TRACKS as t (t.id)}
					{@const slots = slotsFor(t.id)}
					{@const mine = slots.indexOf('you')}
					<span
						class="stand-cell"
						role="img"
						aria-label={mine === -1
							? `${t.label}: you hold no slot yet`
							: `${t.label}: you are in slot ${mine + 1} of 5`}
					>
						<span class="track-code">{trackCode(t.suit)}</span>
						<span class="micro">
							{#each slots as s, i (i)}
								<span class="mslot" class:you={s === 'you'} class:dummy={s === 'dummy'}></span>
							{/each}
						</span>
					</span>
				{/each}
			</span>
		</span>
		<RowMark kind="caret" open={boardOpen} />
	</button>

	{#if boardOpen}
		<!-- The board's own header row names the three tracks in words, so the
		     strip above can stay codes. -->
		<div id="standing-board" class="disclosure-body standing-board">
			{#if anyCount > 0}
				<!-- What the ranks do, once: each is one more rank on the track it is placed on. The glyphs
				     are the two kinds, the same ones the hand wears when they are placed. -->
				<p class="any-note">
					{#if myHearts > 0}
						<span class="any-kind"><AssetTypeIcon type="peer" size={14} />{myHearts}</span>
					{/if}
					{#if myNoAsset > 0}
						<span class="any-kind"><NoAssetGlyph size={14} />{myNoAsset}</span>
					{/if}
					Each <span class="track-code">{ANY_CODE}</span> counts toward whichever track you spend it on, once the claims are
					over.
				</p>
			{/if}
			<TrackBoard
				{players}
				{cards}
				{claims}
				{assets}
				{slotAnys}
				{rankings}
				{committed}
				{doneFlags}
				activeTrack={null}
				{currentPlayerID}
			/>
		</div>
	{/if}
</section>

<style>
	/* The row is a tap row (tapRow.css): its line sits under it while it is shut and
	   moves under the board when it opens, as every disclosure's does. */
	.standing {
		display: flex;
		flex-direction: column;
	}
	.standing-head {
		gap: var(--space-2);
	}
	/* The podium, in secondary: a kind glyph, not a state. */
	.standing-glyph {
		display: block;
		flex: none;
		width: 18px;
		height: 18px;
		color: var(--color-text-secondary);
	}
	.standing-text {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
	}
	.standing-label {
		color: var(--color-text);
		font-size: var(--text-body);
	}
	.any-count {
		color: var(--color-text-secondary);
		font-size: var(--text-small);
		white-space: nowrap;
	}
	.any-note {
		margin: 0 0 var(--space-3);
		color: var(--color-text-secondary);
		font-size: var(--text-small);
		line-height: 1.5;
	}
	.any-kind {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		margin-right: var(--space-2);
		color: var(--color-text);
		vertical-align: middle;
	}
	/* One line at 375px: three codes, each with its five squares. */
	.standing-row {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-1) var(--space-3);
	}
	.stand-cell {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
	}
	.stand-cell .track-code {
		color: var(--color-text-faint);
		letter-spacing: 0.04em;
	}
	/* Five squares, 2px apart. The gap is drawn inside each 10px cell (the square
	   is the cell's ::after, inset 1px) because the spacing scale has no 2px. */
	.micro {
		display: inline-flex;
		align-items: center;
	}
	.mslot {
		position: relative;
		width: 10px;
		height: 8px;
		flex: none;
	}
	.mslot::after {
		content: '';
		position: absolute;
		inset: 0 1px;
		box-sizing: border-box;
		border-radius: calc(var(--radius-piece) / 2);
		border: 1px solid var(--color-border-control);
	}
	.mslot.you::after {
		background: var(--color-accent);
		border-color: var(--color-accent);
	}
	/* Dummies keep the dashed not-a-real-thing treatment, so the strip's five
	   slots read as five slots — three of which nobody can take in a 2-player game. */
	.mslot.dummy::after {
		border-style: dashed;
		border-color: var(--color-border);
	}
	.standing-board {
		padding-top: var(--space-3);
	}
</style>
