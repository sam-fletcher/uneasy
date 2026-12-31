<!--
  PlayerRow.svelte — who is at the table, in one line under the title bar.

  Each player is a chip: their shape and their name in their colour, so the key
  from colour to shape is always on screen. Tapping one opens that player's
  retinue. Two small marks say the only two things worth saying here:

      a clock       the game is waiting on this player. Bright gold on you,
                    secondary on everyone else. It slides in and out of the chip
                    when the player is watching (ChipClock). On another player
                    who has muted the table, or every table, a struck bell stands in its place
                    (owner, 2026-12-25).
      a red badge   on YOUR chip only, on its top-right corner: one or more of
                    your assets is one tear from destruction but still has an
                    empty marginalia slot (the door it opens is your retinue,
                    where you fix it). Nobody else's chip carries one: a
                    notification is about you, and an opponent can do nothing
                    about it from here. No number: the count is in the retinue.
                    The page passes none once the game has ended: nothing can be
                    broken after that, so the badge would point at nothing.
      a blue dot    on ANY chip, in the same corner: an asset in that retinue
                    changed since you last opened it (a note added or torn, a
                    secret you can newly read, an asset new to it). Opening the
                    retinue clears it; the cards inside keep their own dots
                    (#lib/assets/assetNews; owner, 2026-12-05). The two marks never sit
                    on one door (Marks), so on your own chip the red badge wins:
                    it is what you must act on, and the retinue it opens shows
                    the blue on the cards that changed.

  The row never wraps: it scrolls sideways, with no scrollbar and a fade on
  whichever edge has more. Its contents are as wide as the column group below
  (`--table-group`) and centred with it, so the chips line up with the columns
  (owner, 2026-12-11). The row's bottom border still runs the whole window; the
  fades sit at the group's edges. The chips are centred at every width (they were
  left-aligned below 744px). When the
  row overflows, it opens with your own chip in the middle, as far as scrolling
  allows, so it reads out from you; the order stays seat order. At two and
  three columns every chip normally fits without scrolling. Your own chip reads
  "You" (it costs less width than any name and can't be mistaken for another).

  At five players each chip's side padding drops from 12px to 8px (owner, 2026-12-12). Measured
  at 375px with five ordinary names, the row overflowed by 101px; 8px padding takes 40px of
  that, the one saving worth its cost. The 8px gap between chips stays (narrower crowds them
  and invites mis-taps), and so does the 8px screen gutter (it lines the row up with the
  columns). Five names still scroll on a 375px phone; on a 430px one they nearly fit.

  Ranks and the bright-gold ring that used to be here are gone: the clock says
  whose move it is, and the ranks are in the retinue.
-->
<script lang="ts">
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import '#lib/components/shared/chip.css';
	import { tick } from 'svelte';
	import type { Player } from '#lib/api/index.js';
	import ChipClock from '#lib/components/table/ChipClock.svelte';
	import CornerMark from '#lib/components/shared/CornerMark.svelte';

	interface Props {
		players: Player[];
		currentPlayerID: number | null;
		/** Every player the game is waiting on. */
		waitingPlayerIDs: Set<number>;
		/** The players who have muted this table's reminders, or every table's. */
		mutedPlayerIDs?: ReadonlySet<number>;
		/** Player id → how many of their assets are needlessly at risk. Only
		 *  whether it is above zero is drawn. */
		atRiskByPlayer: Map<number, number>;
		/** The players whose retinue holds an asset changed since the viewer last
		 *  opened it (#lib/assets/assetNews chipDots). */
		newByPlayer?: ReadonlySet<number>;
		/** False until the table's first full load has landed. The viewer's chip is
		 *  centred once, and only then: a clock that arrives later widens its chip
		 *  and would undo the scroll. */
		settled?: boolean;
		onSelect: (playerID: number) => void;
	}

	const {
		players,
		currentPlayerID,
		waitingPlayerIDs,
		mutedPlayerIDs = new Set(),
		atRiskByPlayer,
		newByPlayer = new Set(),
		settled = true,
		onSelect,
	}: Props = $props();

	// ── Sideways scroll, with a fade on the edge that is clipped ───────────
	// A few px of tolerance absorbs sub-pixel rounding between scrollWidth and
	// clientWidth, so the fade doesn't flicker on for a row that in fact fits.
	const FADE_SLOP_PX = 4;
	// From this many players the chips take the narrower padding (header comment).
	const CROWDED_AT = 5;
	let rowEl = $state<HTMLElement | null>(null);
	let fadeLeft = $state(false);
	let fadeRight = $state(false);
	let ownChipShown = false;

	function updateFade() {
		if (!rowEl) return;
		const { scrollLeft, scrollWidth, clientWidth } = rowEl;
		fadeLeft = scrollLeft > FADE_SLOP_PX;
		fadeRight = scrollLeft + clientWidth < scrollWidth - FADE_SLOP_PX;
	}

	$effect(() => {
		void players.length;
		if (!rowEl) return;
		void tick().then(updateFade);
		const observer = new ResizeObserver(updateFade);
		observer.observe(rowEl);
		return () => observer.disconnect();
	});

	// The viewer's own chip is centred in the row once on load, as far as scrolling
	// allows (owner, 2026-12-11): an overflowing row opens with you in the middle
	// and reads out from there. The row never follows whoever's move it is
	// afterwards, so the order stays predictable. This moves only the row's own
	// scroll; scrollIntoView would also scroll the page's ancestors.
	$effect(() => {
		if (ownChipShown || !settled || !rowEl || currentPlayerID == null || players.length === 0) return;
		ownChipShown = true;
		// Fonts too: a name drawn in the fallback face is a different width.
		void document.fonts.ready
			.then(() => tick())
			.then(() => {
				const row = rowEl;
				const chip = row?.querySelector<HTMLElement>(`[data-player-id="${currentPlayerID}"]`);
				if (!row || !chip) return;
				// The distance from the row's middle to the chip's middle. The browser
				// clamps the scroll to the row's ends, which is "as far as it allows".
				const rowBox = row.getBoundingClientRect();
				const chipBox = chip.getBoundingClientRect();
				row.scrollLeft += chipBox.left + chipBox.width / 2 - (rowBox.left + rowBox.width / 2);
			});
	});
</script>

<div class={['player-row', { 'fade-left': fadeLeft, 'fade-right': fadeRight }]}>
	<nav
		class={['players', { crowded: players.length >= CROWDED_AT }]}
		aria-label="Players"
		bind:this={rowEl}
		onscroll={updateFade}
	>
		{#each players as player (player.id)}
			{const isMe = $derived(player.id === currentPlayerID)}
			{const waiting = $derived(waitingPlayerIDs.has(player.id))}
			{const muted = $derived(!isMe && mutedPlayerIDs.has(player.id))}
			{const atRisk = $derived(isMe && (atRiskByPlayer.get(player.id) ?? 0) > 0)}
			{const isNew = $derived(!atRisk && newByPlayer.has(player.id))}
			<button
				type="button"
				class="chip compact row-chip"
				data-player-id={player.id}
				title={player.display_name}
				aria-label={`View ${player.display_name}'s retinue${isMe ? ' (you)' : ''}${waiting ? (isMe ? ' — your move' : muted ? ' — their move, reminders muted' : ' — their move') : ''}${atRisk ? ' — some assets need marginalia' : ''}${isNew ? ' — something new' : ''}`}
				onclick={() => onSelect(player.id)}
			>
				<PlayerName {player} name={isMe ? 'You' : player.display_name} label fixed />
				<ChipClock {waiting} {isMe} {muted} />
				{#if atRisk}
					<!-- The chip's aria-label says it in words. -->
					<CornerMark tone="act" />
				{:else if isNew}
					<CornerMark tone="new" />
				{/if}
			</button>
		{/each}
	</nav>
</div>

<style>
	/* Wraps the scroller so the edge fades can sit over it without being
	   scrolled away with it. */
	.player-row {
		position: relative;
		flex: none;
		border-bottom: 1px solid var(--color-border);
	}
	.player-row::before,
	.player-row::after {
		content: '';
		position: absolute;
		top: 0;
		bottom: 0;
		/* At the group's edges, not the window's: the row's border runs the window,
		   but its contents stop at the group (the table page's --table-group). */
		width: var(--space-5);
		pointer-events: none;
		opacity: 0;
		transition: opacity 0.15s ease;
		z-index: 1;
	}
	.player-row::before {
		left: max(0px, calc(50% - var(--table-group) / 2));
		background: linear-gradient(to right, var(--color-bg), transparent);
	}
	.player-row::after {
		right: max(0px, calc(50% - var(--table-group) / 2));
		background: linear-gradient(to left, var(--color-bg), transparent);
	}
	.player-row.fade-left::before {
		opacity: 1;
	}
	.player-row.fade-right::after {
		opacity: 1;
	}
	/* The hint still appears; it just doesn't ease in. */
	@media (prefers-reduced-motion: reduce) {
		.player-row::before,
		.player-row::after {
			transition: none;
		}
	}

	/* Centred at every width. `safe` keeps the row's start reachable when it
	   overflows; the script above then centres the viewer's own chip. */
	.players {
		display: flex;
		/* The column group's width, centred (the table page's --table-group): the
		   window when it is narrower. */
		width: min(100%, var(--table-group));
		margin-inline: auto;
		gap: var(--space-2);
		overflow-x: auto;
		scrollbar-width: none;
		-webkit-overflow-scrolling: touch;
		justify-content: safe center;
		padding: var(--space-1) var(--layout-gutter) var(--space-3);
	}
	.players::-webkit-scrollbar {
		display: none;
	}

	/* chip.css gives the shape of a chip; the name inside is a fixed
	   <PlayerName>, so it keeps the player's colour inside the chip. */
	.row-chip {
		position: relative;
		/* The chip is a pill, so its box corner is empty air: this puts the badge's
		   centre ~4px in from each edge, on the curve (CornerMark). The ring then
		   reaches 3px above the chip, inside the scroller's 4px top padding, so
		   nothing is clipped and the row's height is unchanged. */
		--corner-top: -1px;
		--corner-right: -1px;
		flex: none;
		/* The name and the waiting clock after it sit 4px apart (--space-1), as the
		   shape sits from the name. ChipClock's window covers the gap and the chip's
		   right padding. CornerMark is absolutely placed, so the gap never reaches it. */
		gap: var(--space-1);
	}

	/* Five players: 8px side padding, not 12. ChipClock reads --row-chip-pad, so its
	   window still ends at the chip's inner edge. */
	.players.crowded .row-chip {
		--row-chip-pad: var(--space-2);
		padding-inline: var(--row-chip-pad);
	}

	/* Names shorten to a set width: a scrolled name is one gesture away, and the
	   full name is on the chip's title and in the retinue it opens. */
	.row-chip :global(.player-name-text) {
		max-width: 12ch;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}
	@media (min-width: 744px) {
		.row-chip :global(.player-name-text) {
			max-width: 20ch;
		}
	}
</style>
