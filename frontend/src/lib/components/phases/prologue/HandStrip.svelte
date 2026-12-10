<!-- HandStrip.svelte
  The ANY ranks the active player holds during the prologue ranking declare
  step: hearts, and ranks that came with no asset. Tap one to put it on the
  active track, tap a placed one to take it back. A rank that is doing work on
  the active track renders placed; a greyed (wasted) one would be refunded at
  resolution and returns to the player unaffected.

  A heart wears its Peer icon and a no-asset rank the short dash (the glyph a
  claim slot with no asset wears), so the two read apart at a glance and count
  the same: each is one rank on the track it is placed on, and there are no card
  weights (DECISIONS, "Simultaneous Prologue rounds").

  Ranks locked into a previously-resolved track are disabled — and wear that
  track's code in place of ANY, so the card says where it went.

  NO HEADING OF ITS OWN. The play area's step heading ("Spend ANY cards on
  Power", drawn by the table page) is the one heading on the screen, so this
  panel is a sentence and the cards. The sentence is the rule that makes the step
  safe ("any you don't need come back"), directly above the cards: the reason a
  new player hesitates over the first tap is the fear of wasting a card, and this
  answers it. It used to be headed "Maximum commitment if needed" and then "Spend
  on Power"; a playtester never realised the cards were tappable at all.

  NO BOX. The cards are game pieces and keep theirs (a warm border, a piece's
  corner); the panel around them is a group, which gets space, not a frame.

  THE CARD IS A CONTROL, and its state is one thing at a time. Resting: a piece
  reading ANY and its glyph. Committed to the live track: the 2px bright-gold
  border that means "you picked this", and the code it now wears (POW), with no
  fill. Committed but doing nothing: the same, struck and dimmed. Spent on an
  earlier track: faint, with that track's code.

  The deck is gone from the screen (adr/PROLOGUE_UX_ROUND2_PLAN.md, decision 1 +
  the owner's Session 3 ruling): they wear the ANY code, the same word the choosing
  view names. The code comes from trackCode('H') rather than a literal, so it
  cannot drift from the tiles. The API still calls them hearts; that is storage,
  not vocabulary. The word on screen is "ANY".
-->
<script lang="ts">
	import AssetTypeIcon from '#lib/components/AssetTypeIcon.svelte';
	import NoAssetGlyph from '#lib/components/NoAssetGlyph.svelte';
	import type { CommittedHeart, PlayerCardRow, PrologueSlotAnyRow, PrologueTrack } from '#lib/api/index.js';
	import { rankKey } from '#lib/prologue/refund.js';
	import { codeForTrack, labelForTrack, trackCode } from '#lib/prologue/choosing.js';

	interface Props {
		myCards: PlayerCardRow[];
		/** The ranks that came with no asset, the viewer's own. */
		mySlotAnys: PrologueSlotAnyRow[];
		committed: CommittedHeart[];
		activeTrack: PrologueTrack;
		/** Rank keys (refund.ts rankKey) of the placed ranks that are doing work. */
		brightSet: Set<number>;
		resolvedTracks: Set<PrologueTrack>;
		onCommit: (key: number) => void;
		onRetract: (key: number) => void;
	}

	let { myCards, mySlotAnys, committed, activeTrack, brightSet, resolvedTracks, onCommit, onRetract }: Props = $props();

	/** One rank the viewer holds, whichever kind: the key is rankKey's (a heart's card id, or a
	 *  no-asset rank's negated row id). Hearts first, then the no-asset ranks, each by id, so the
	 *  hand never reshuffles while ranks are placed. */
	const myRanks = $derived([
		...myCards
			.filter((c) => c.card_suit === 'H')
			.sort((a, b) => a.id - b.id)
			.map((c) => ({ key: rankKey({ card_id: c.id, slot: false }), slot: false })),
		...[...mySlotAnys]
			.sort((a, b) => a.id - b.id)
			.map((s) => ({ key: rankKey({ card_id: s.id, slot: true }), slot: true })),
	]);

	function committedFor(key: number): CommittedHeart | undefined {
		return committed.find((h) => rankKey(h) === key);
	}

	function isLocked(key: number): boolean {
		const c = committedFor(key);
		if (!c) return false;
		return c.track !== activeTrack && resolvedTracks.has(c.track);
	}

	/** The resolved track a locked rank was spent on. Only meaningful when
	 *  isLocked is true — a refunded rank leaves `committed` entirely at
	 *  resolution, so anything still in there on a resolved track is spent. */
	function lockedTrack(key: number): PrologueTrack | null {
		const c = committedFor(key);
		return c && isLocked(key) ? c.track : null;
	}

	function isOnActive(key: number): boolean {
		const c = committedFor(key);
		return c?.track === activeTrack;
	}

	// No in-flight lock. The parent applies a tap locally and syncs behind it,
	// coalescing repeats, so there is no window where a tap has to be refused —
	// and a `busy` gate here would refuse taps for a whole round trip while the
	// card visibly looked ready for the next one.
	function handleClick(key: number) {
		if (isLocked(key)) return;
		if (isOnActive(key)) {
			onRetract(key);
		} else {
			onCommit(key);
		}
	}

	const trackName = $derived(labelForTrack(activeTrack));

	const availableCount = $derived(myRanks.filter((h) => !isLocked(h.key)).length);
	const onActiveCount = $derived(myRanks.filter((h) => isOnActive(h.key)).length);
	const brightOnActive = $derived(myRanks.filter((h) => isOnActive(h.key) && brightSet.has(h.key)).length);
	/** Is anything currently struck? The caption under the hand explains the
	 *  strike, so it only earns its two lines while a struck card is on screen. */
	const anyWasted = $derived(onActiveCount > brightOnActive);

	/**
	 * Every ANY rank is gone into an earlier track. Distinct from holding none
	 * at all, and previously indistinguishable from it: the empty-state copy
	 * keys off `myRanks.length`, which is still > 0 here, so this player got the
	 * full commit UI — a heading urging them to spend, two ghost chips and
	 * "0 of 2 available" — with nothing saying the step was over for them. It is
	 * a guaranteed state by Esteem for anyone who spent early.
	 */
	const allSpent = $derived(myRanks.length > 0 && availableCount === 0);
</script>

<div class="hand-strip">
	<p class="hand-hint">
		{#if myRanks.length === 0}
			<!-- Not "no ANY cards": in this step the hand is *entirely* these cards,
			     so the qualifier was always redundant. The server stops waiting on
			     a player with nothing to place, so the sentence says that: the
			     reassurance a player needs when a screen has no control on it is
			     that nobody is stuck behind them. -->
			Nothing to place on this track — it resolves without waiting on you.
		{:else if allSpent}
			Everything you could place is locked into an earlier track — this one resolves without waiting on you.
		{:else}
			Tap one to put it on {trackName}. Place as many as you're willing to spend; any you don't end up needing come back
			to you.
		{/if}
	</p>
	{#if myRanks.length > 0}
		<div class="wild-hand">
			{#each myRanks as h (h.key)}
				{@const onActive = isOnActive(h.key)}
				{@const locked = isLocked(h.key)}
				{@const lockedOn = lockedTrack(h.key)}
				{@const greyHere = onActive && !brightSet.has(h.key)}
				<button
					type="button"
					class="wild-card"
					class:on-active={onActive}
					class:grey={greyHere}
					class:locked
					disabled={locked}
					onclick={() => handleClick(h.key)}
					aria-pressed={locked ? undefined : onActive}
					title={locked
						? lockedOn
							? `Spent on ${labelForTrack(lockedOn)}`
							: 'Locked into a resolved track'
						: onActive
							? greyHere
								? `On ${trackName} but currently wasted (would come back)`
								: `On ${trackName}, doing work`
							: `Tap to put on ${trackName}`}
				>
					<!--
					     THE CODE IS THE CARD'S STATE. A card reads ANY while it is
					     still a choice, becomes this track's code the instant it is
					     placed, and keeps the code of whatever track finally took it.
					     Retract it — or let resolution refund it — and it goes back to
					     ANY, because it is one again. Three cards reading EST / ANY /
					     POW need no key.
					-->
					<span class="wild-code">
						{lockedOn ? codeForTrack(lockedOn) : onActive ? codeForTrack(activeTrack) : trackCode('H')}
					</span>
					<span class="wild-glyph">
						{#if h.slot}
							<NoAssetGlyph size={16} />
						{:else}
							<AssetTypeIcon type="peer" size={16} />
						{/if}
					</span>
				</button>
			{/each}
		</div>
		<!-- One caption for the whole hand rather than one per 44px card. Only
		     rendered when a card is actually in that state, so it reads as a
		     legend for what the reader is looking at rather than a standing rubric. -->
		{#if anyWasted}
			<p class="hand-note">
				A struck-out code means that one isn't changing your rank — it comes back to you at resolution, costing you
				nothing.
			</p>
		{/if}
	{/if}
</div>

<style>
	.hand-strip {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}
	.hand-hint {
		margin: 0;
		color: var(--color-text);
		font-size: var(--text-body);
		line-height: 1.5;
	}
	.wild-hand {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}
	.hand-note {
		margin: 0;
		color: var(--color-text-faint);
		font-size: var(--text-label);
		line-height: 1.4;
	}

	/* The card itself, at tap size: the code it is, and the glyph of what it is (a heart's Peer
	   icon, or a no-asset rank's dash). A game piece, so it keeps a box: the warm piece border and a piece's corner. */
	.wild-card {
		display: inline-flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: var(--space-1);
		box-sizing: border-box;
		width: 56px;
		height: 64px;
		padding: var(--space-1) var(--space-2);
		background: var(--color-surface);
		border: 1px solid var(--color-border-piece);
		border-radius: var(--radius-piece);
		color: var(--color-text);
		font-family: inherit;
		cursor: pointer;
		transition:
			transform 80ms ease,
			opacity 120ms ease;
	}
	.wild-code {
		font-size: var(--text-label);
		font-weight: 600;
		letter-spacing: 0.08em;
		line-height: 1;
	}
	.wild-glyph {
		display: inline-flex;
		color: var(--color-text-secondary);
	}
	.wild-card:hover:not(:disabled) {
		transform: translateY(-1px);
	}
	/* Selected is a 2px bright-gold border and nothing else (no fill, no wash). */
	.wild-card.on-active {
		border-color: var(--color-you);
		box-shadow: inset 0 0 0 1px var(--color-you);
	}
	/* Committed here, but the track ranks the same without it — resolution refunds
	   it. Struck as well as dimmed: dim alone reads as "quiet", and this needs to
	   read as "cancelled". The board shows the same fact dimmed only. */
	.wild-card.grey {
		opacity: 0.55;
	}
	.wild-card.grey .wild-code {
		text-decoration: line-through;
		text-decoration-thickness: 1px;
	}
	/* Spent on an earlier track. It is not an affordance any more, and the code it
	   wears (POW / KNO) is what says where it went. */
	.wild-card.locked {
		opacity: 0.75;
		border-color: var(--color-border);
		color: var(--color-text-faint);
		cursor: not-allowed;
	}
	.wild-card:disabled {
		cursor: not-allowed;
	}
	.wild-card:focus-visible {
		outline: 2px solid var(--color-you);
		outline-offset: 2px;
	}
	/* Reduced motion: the lift on hover is decoration on an affordance the border
	   and the tap target already carry. */
	@media (prefers-reduced-motion: reduce) {
		.wild-card {
			transition: none;
		}
		.wild-card:hover:not(:disabled) {
			transform: none;
		}
	}
</style>
