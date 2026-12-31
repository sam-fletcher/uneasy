<!--
  TableRow.svelte — one of your tables, as a row of the profile's list.

  A tappable row, not a card: the arrow at its end says it opens something, a
  hairline separates it from the next, and nothing about it is boxed or
  filled. Boxes are for controls and game pieces; a row is pressed as a
  whole, and its arrow is what says so. Two lines:

    first   the table's own title (#lib/table/tableTitle), the same words the table
            page's title bar says, so the row tells you what you'll find when
            you open it. At its end, when chat has gone unread, the blue
            "new" dot and "N unread" in plain words. ("Unread" because away
            from the messages it says what is counted; the chat's own divider,
            where the new messages start, says "N new".)
    second  who is at the table: each player as their shape and their name in
            their colour. They are not drawn as chips: the row is the control,
            and a chip shape would say each name can be pressed on its own.
            The clock sits beside whoever the game is waiting on, bright gold
            on you and grey on anyone else. Your own name stays your name, not
            "You": your seat, and so your shape and colour, can differ from
            one table to the next, and the name is what stays the same.

  An archived table's row reads the same, title and all, but shows no turn: no
  clock, no bell (owner, 2026-12-12). The group it sits in says why.

  Once this table's reminders have ended, the bell gives way to a third line
  across the row's full width: the struck bell, "Reminders have ended" and
  "Restart reminders" (owner, 2026-12-25). While every table is muted no row
  says that, and every bell reads "Muted" (lib/notifications/tableBell.ts). While no device
  can be reached, no row has either (`cutOff`).

  No join code. Who is seated is how you recognise a table, and you only need
  the code to invite someone, which you do from the table itself.

  Two focusable things, in reading order: open the table, then (when this
  table is waiting on you) the reminder bell, which says "Mute" or "Muted"
  under its glyph and opens a mute sheet (this table's, or the one for every
  table while that mute runs), or the ended line's button. A
  <button> cannot sit inside an <a>, so the row is a positioned box and the two
  are siblings; the link stretches over the whole row through ::after so the
  full row stays one tap target, and the bell and the ended line sit above that
  overlay on their own layer. The arrow is drawn beneath the overlay, so a tap
  on it opens the table too.
-->
<script lang="ts">
	import { resolve } from '$app/paths';
	import '#lib/components/shared/actionButton.css';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import '#lib/components/shared/tapRow.css';
	import type { MyTable } from '#lib/api/index.js';
	import { tableTitle } from '#lib/table/tableTitle.js';
	import { remindersEnded, tableBell } from '#lib/notifications/tableBell.js';
	import { isOver } from '#lib/table/tableGroups.js';
	import BellGlyph from '#lib/components/BellGlyph.svelte';
	import ClockMark from '#lib/components/shared/ClockMark.svelte';
	import NewDot from '#lib/components/shared/NewDot.svelte';
	import RowMark from '#lib/components/shared/RowMark.svelte';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';

	interface Props {
		table: MyTable;
		/** The last mute or Unmute for this table failed and its sheet is shut; drawn at the top of
		 *  this row, above its title and bell (docs/style/errors.md). */
		muteError?: string;
		/** The last "Restart reminders" for this table failed; drawn in the same place. */
		restartError?: string;
		/** A reminder write is out, so "Restart reminders" is off. */
		pending?: boolean;
		/** The mute on every table while it runs, else null. */
		everyMutedUntil?: string | null;
		/** No device of the account can be reached: no bell, "Muted" or ended line. */
		cutOff?: boolean;
		/** The bell was tapped: open its mute sheet. */
		onBell?: (table: MyTable) => void;
		/** "Restart reminders" was tapped. */
		onRestart?: (table: MyTable) => void;
	}

	const {
		table: t,
		muteError,
		restartError,
		pending = false,
		everyMutedUntil = null,
		cutOff = false,
		onBell,
		onRestart,
	}: Props = $props();

	const over = $derived(isOver(t));
	const bell = $derived(tableBell(t, everyMutedUntil, Date.now(), cutOff));
	const ended = $derived(remindersEnded(t, everyMutedUntil, Date.now(), cutOff));
	// An error belongs to the control that raised it, and goes with it.
	const failed = $derived(bell ? muteError : ended ? restartError : undefined);
	const failedKey = $derived(`${bell ? 'mute' : 'restart'}:${t.game_id}`);
	// Unread chat shows whatever the phase. The dot means "new since you looked",
	// and that holds on a finished table too (R19-40-A): a debrief posted after
	// the game ends is exactly what a player should see. The Finished heading
	// already keeps these rows below every table that wants a move, so the dot
	// doesn't compete with them.
	const unread = $derived(t.unread_count);

	// "99+ unread": the number hints at which table has more waiting, and stops
	// being exact past a screenful of chat.
	const unreadWords = $derived(`${unread > 99 ? '99+' : unread} unread`);

	// The clock and the colour are pictures, so each player's row also carries
	// the words for a screen reader (visually hidden, in reading order).
	function stateWords(playerID: number, waited: boolean): string {
		const you = playerID === t.player_id;
		return `${you ? ' (you)' : ''}${waited ? `, the game is waiting on ${you ? 'you' : 'them'}` : ''}`;
	}
</script>

<!-- data-action and data-error: the profile page scrolls a failed control and its message into view. -->
<li class="table-row tap-row" data-action="mute:{t.game_id}">
	<!-- Only while its control is there: once the wait has passed, so has the failure. -->
	{#if failed}<div class="row-error" data-error={failedKey}>
			<ErrorText message={failed} />
		</div>{/if}
	<a class="table-link" href={resolve('/table/[id]', { id: String(t.game_id) })}>
		<span class="title-line">
			<span class="title">{tableTitle(t)}</span>
			{#if unread > 0}
				<!-- The words say it, so the dot is decoration for a screen reader. -->
				<span class="unread">
					<span class="unread-dot" aria-hidden="true"><NewDot /></span>
					<span class="unread-words">{unreadWords}</span>
				</span>
			{/if}
		</span>
		<span class="players">
			{#each t.players as p (p.id)}
				{const waited = $derived(!over && t.waiting_on_player_ids.includes(p.id))}
				<span class="player">
					<PlayerName player={p} label />
					{#if waited}
						<ClockMark tone={p.id === t.player_id ? 'you' : 'other'} />
					{/if}
					<span class="sr-only">{stateWords(p.id, waited)}</span>
				</span>
			{/each}
		</span>
	</a>
	{#if bell}
		<button
			class="bell"
			class:muted={bell.struck}
			type="button"
			aria-haspopup="dialog"
			title={bell.title}
			aria-label={bell.label}
			onclick={() => onBell?.(t)}
		>
			<BellGlyph size={20} struck={bell.struck} />
			<span class="bell-word">{bell.word}</span>
		</button>
	{/if}
	<RowMark kind="arrow" />
	<!-- After the arrow, which stays with the title and names: this takes a line of its own. -->
	{#if ended}
		<div class="ended">
			<span class="ended-words">
				<BellGlyph size={16} struck />
				Reminders have ended
			</span>
			<button
				class="action-btn secondary"
				type="button"
				data-action="restart:{t.game_id}"
				aria-label="Restart reminders for {tableTitle(t)}"
				disabled={pending}
				onclick={() => onRestart?.(t)}
			>
				Restart reminders
			</button>
		</div>
	{/if}
</li>

<style>
	/* The row is the positioned box: it holds the link, the bell and the arrow
	   side by side. The shared .tap-row recipe (shared/tapRow.css) supplies its
	   layout, 44px minimum height and the hairline below. What it can't supply
	   is the pressable part: that recipe styles the <a> or <button> itself
	   (a:hover, a:focus-visible), but here the <a> can't hold the bell, so it is
	   the li that carries the hover, and the link's ::after carries the focus
	   ring (below). Only the extra padding of a two-line row is overridden. */
	.table-row {
		position: relative;
		flex-wrap: wrap;
		padding: var(--space-3) 0;
		/* The bell's strike is cut in the colour it sits on. */
		--bell-strike-bg: var(--color-bg);
	}
	@media (hover: hover) {
		.table-row:hover {
			background: var(--color-surface);
			--bell-strike-bg: var(--color-surface);
		}
	}

	.table-link {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		color: inherit;
		text-decoration: none;
	}
	.table-link::after {
		content: '';
		position: absolute;
		inset: 0;
	}
	/* The ring is drawn on the overlay, so it traces the whole row, and INSIDE
	   it so the list's edges never clip it. Bright gold: it is yours, the
	   keyboard user's. */
	.table-link:focus-visible {
		outline: none;
	}
	.table-link:focus-visible::after {
		outline: 2px solid var(--color-you);
		outline-offset: -2px;
	}

	.title-line {
		min-height: 1.5rem;
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}
	.title {
		min-width: 0;
		font-size: var(--text-body);
		color: var(--color-text);
	}
	/* "4 new" sits at the end of the first line, in plain main text. The dot
	   marks that something is unread and the number says how much. */
	.unread {
		margin-left: auto;
		flex: none;
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		font-size: var(--text-label);
		color: var(--color-text);
		white-space: nowrap;
	}
	.unread-dot {
		display: inline-flex;
	}

	/* The players wrap onto more lines rather than scrolling: this is a list to
	   scan, and the longest roster is five names. */
	.players {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-1) var(--space-3);
	}
	.player {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		font-size: var(--text-small);
		min-width: 0;
	}
	/* A long name costs an ellipsis, not a row: 26ch is the backstop the header
	   chips use for a pathological run of wide glyphs. */
	.player :global(.player-name-text) {
		max-width: 26ch;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}
	/* Off-screen for the eye, in the reading order for a screen reader. */
	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		padding: 0;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}

	/* At least 44px each way, the house minimum, with the word under the 20px
	   glyph: a bare icon was missed (DECISIONS, "Quieter reminders"). Above the
	   link's overlay, so a tap on it never also opens the table. */
	.bell {
		position: relative;
		z-index: 1;
		flex: none;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		min-width: var(--size-tap);
		min-height: var(--size-tap);
		padding: 0;
		border: none;
		border-radius: var(--radius-control);
		background: none;
		/* Plain text, not a de-emphasised grey: a greyed bell would read as
		   "reminders are off", the opposite of what an un-struck bell means.
		   Not gold either: gold on this row already means you (the clock). */
		color: var(--color-text);
	}
	.bell-word {
		font-size: var(--text-label);
		line-height: 1.2;
	}
	.bell {
		cursor: pointer;
	}
	.bell:focus-visible {
		outline: 2px solid var(--color-you);
		outline-offset: -2px;
	}
	/* Muted is the player's own choice with nothing wrong about it, so it takes
	   the quiet secondary text. */
	.bell.muted {
		color: var(--color-text-secondary);
	}
	/* Reminders that ended are the system's doing, and the news that nobody is
	   being reminded here, so the line takes the warning orange, as the
	   Retinue's reminder line does. Not red: that is for errors and things at
	   risk. It takes the row's full width, above the link's overlay, so a tap on
	   it never opens the table. In a narrow row the button wraps under the
	   words and stays at the right end. */
	.ended {
		flex: 1 1 100%;
		position: relative;
		z-index: 1;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
		font-size: var(--text-small);
		color: var(--color-warning);
	}
	.ended-words {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
	}
	.ended .action-btn {
		margin-left: auto;
		align-self: center;
	}
	/* The error line takes the row's full width, above the title and the bell. It sits
	   above the link's overlay, so reading or tapping it never opens the table. */
	.row-error {
		flex: 1 1 100%;
		position: relative;
		z-index: 1;
	}
</style>
