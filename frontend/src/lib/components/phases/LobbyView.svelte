<!-- LobbyView.svelte
  Lobby phase: the two questions a player arrives with — *what am I supposed
  to do* and *who else is here* — answered in that order.

  Rebuilt from adr/LOBBY_AND_CHECKLIST_PLAN.md D5 after a playtester joined a
  table and could not tell what was expected of them. For a guest the answer is
  *nothing*, so one sentence says so; the table and three optional things to do
  while waiting follow. Order matters: the old page led with the Join Code, an
  invite tool aimed at someone who by definition had already used the code, and
  buried the rules below the fold.

  The facilitator gets the same top slot, filled with the one thing that IS
  theirs to do: start the game. There is never both a guest's sentence and a
  start button.

  The screen draws no heading of its own. The table page draws the who-line and
  the one heading above this view ("Gather the table" while one seat is filled,
  then "Start the Prologue"), so what is left here is one sentence, the host's
  button, and the table and the optional things under it (Round 8, "Screens
  outside a plan" in the decisions file).

  Nothing here is framed. Each section is set apart by its small label and the gap
  around it, the seats are plain lines and the checklist rows are the house
  tappable row. Only what can be pressed has an outline: the buttons by the
  sentence.

  Inviting is a button there, not the dashed "empty chair" that sat under the
  seats until 2026-12-04: a host alone saw a greyed Start Prologue as the
  loudest thing on screen and the invite as a quiet row far below it. It shares
  the table's join link (routes/join/[code]); the code stays as a line under it,
  for reading aloud.
-->
<script lang="ts">
	import '#lib/components/shared/actionButton.css';
	import '#lib/components/shared/statusText.css';
	import '#lib/components/shared/subHeading.css';
	import { startPrologue } from '#lib/api/index.js';
	import type { Game, Player, PresenceMember } from '#lib/api/index.js';
	import {
		readPush,
		enablePush,
		onPushPermissionChange,
		pushReadingAtOnce,
		turnOnError,
		type PushState,
	} from '#lib/notifications/push.js';
	import { browserState, pushDevices, type PushReading } from '#lib/notifications/pushDevices.js';
	import { createPushReads } from '#lib/notifications/pushReads.js';
	import { install, installScreen } from '#lib/notifications/install.js';
	import { keepInstallFocus } from '#lib/notifications/installFocus.svelte.js';
	import InstallRow from '#lib/components/shared/InstallRow.svelte';
	import PushHelp from '#lib/components/shared/PushHelp.svelte';
	import ChecklistRow from '#lib/components/shared/ChecklistRow.svelte';
	import TableRoster from '#lib/components/shared/TableRoster.svelte';
	import FlagGlyph from '../FlagGlyph.svelte';
	import BellGlyph from '../BellGlyph.svelte';
	import { onMount } from 'svelte';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import { joinLink } from '#lib/joinLink.js';

	let {
		gameID,
		game,
		players,
		members,
		currentPlayerID,
		waitingPlayerIDs,
		isFacilitator,
		vapidPublicKey,
		accountOn = $bindable(),
		tonesSetCount,
		onOpenTones,
		onOpenHelp,
	}: {
		gameID: string;
		game: Game;
		players: Player[];
		/** Live presence, for the roster's online rings. */
		members: PresenceMember[];
		currentPlayerID: number | null;
		/** The same set that rings the header chips. */
		waitingPlayerIDs: Set<number>;
		isFacilitator: boolean;
		vapidPublicKey: string;
		/** False for an account that switched notifications off and has not turned
		 *  a device on since. Null until the account has been read. */
		accountOn: boolean | null;
		/** Tone topics the table has actually taken a position on. */
		tonesSetCount: number;
		onOpenTones: () => void;
		onOpenHelp: () => void;
	} = $props();

	let error = $state('');

	// ── The table ─────────────────────────────────────────────────────────────
	const MAX_PLAYERS = 5;
	const MIN_PLAYERS = 2;
	const seatsLeft = $derived(Math.max(0, MAX_PLAYERS - players.length));
	const capacityLine = $derived(
		seatsLeft === 0 ? `${players.length} seated · table full` : `${players.length} seated · room for ${seatsLeft} more`,
	);

	// ── Inviting ──────────────────────────────────────────────────────────────
	// What's shared is the bare join link (lib/joinLink.ts), with no sentence:
	// the link preview makes the pitch and the sender's own words persuade
	// (owner, 2026-12-04, DECISIONS "Sharing"). A phone opens its own
	// share sheet, which is what inviting means there. Anywhere else the link is
	// copied: desktop browsers have navigator.share too, but a laptop user
	// expects a copy, so a coarse pointer is the test.
	// The note under the buttons: "Link copied." (done), or the link itself
	// when the clipboard refused, which is nothing to celebrate.
	let inviteNote = $state<{ text: string; copied: boolean } | null>(null);
	let inviteNoteTimer: ReturnType<typeof setTimeout> | null = null;
	function showInviteNote(text: string, copied: boolean, ms: number) {
		inviteNote = { text, copied };
		if (inviteNoteTimer) clearTimeout(inviteNoteTimer);
		inviteNoteTimer = setTimeout(() => (inviteNote = null), ms);
	}
	async function invite() {
		const url = joinLink(window.location.origin, game.join_code);
		if (typeof navigator.share === 'function' && matchMedia('(pointer: coarse)').matches) {
			try {
				await navigator.share({ title: 'Uneasy Lies the Head', url });
				return;
			} catch (e) {
				// Closing the sheet is a choice, not a failure. Anything else
				// (a browser that refuses) falls through to copying.
				if (e instanceof DOMException && e.name === 'AbortError') return;
			}
		}
		try {
			await navigator.clipboard.writeText(url);
			showInviteNote('Link copied.', true, 2000);
		} catch {
			// Clipboard refused (permissions, an insecure context): show the
			// link so it can be copied by hand.
			showInviteNote(url, false, 15000);
		}
	}

	// ── Phase advancement ─────────────────────────────────────────────────────
	let advancing = $state(false);
	const canStart = $derived(players.length >= MIN_PLAYERS);
	async function advancePhase() {
		if (advancing || !canStart) return;
		advancing = true;
		error = '';
		try {
			await startPrologue(gameID);
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not advance phase.';
		} finally {
			advancing = false;
		}
	}

	// ── Notifications row ─────────────────────────────────────────────────────
	// Was a dismissible soft-ask card with its dismissal written to
	// localStorage *permanently* — so the one task that makes asynchronous play
	// work could be invisible for good after a single "Not now" (D5, finding
	// 5). A 44px collapsed row carrying a status chip cannot nag, so there is
	// nothing left to dismiss and no key to remember.
	//
	// The row shows in every browser and claims nothing until this one has been
	// read, bar what can be told at once (an iPhone without the app, a browser
	// with no push). lib/notifications/pushReads.ts has the read's time limit and the order it
	// keeps with a tap.
	let reading = $state<PushReading | null>(pushReadingAtOnce());
	// Whether this browser is on, by the server's list (lib/notifications/pushDevices.ts). A switched-off account
	// (DECISIONS, "Quieter reminders") reads off: it gets nothing from a subscribed browser until the
	// device is saved again, which is what the button does.
	const pushState = $derived(browserState(reading, $pushDevices, accountOn));
	let pushBusy = $state(false);
	let pushError = $state('');
	// The last tap left the device off: the browser's prompt was closed without an answer.
	let pushNothingChanged = $state(false);

	// A server without push keys, once the account has answered (`accountOn` is null until it has).
	const unconfigured = $derived(accountOn !== null && vapidPublicKey === '');

	// "Play on the app" (lib/notifications/install.ts). Opening the row takes a new drawing, as a return does.
	install.draw();
	const installing = $derived(installScreen(pushState, !unconfigured, $install));
	keepInstallFocus(() => installing.row.place, '[aria-controls="lobby-push-body"]');

	// What the row draws. A server that can't push draws the row as for off, and a tap says so; an
	// iPhone without the app, and a browser with no push, say that first.
	const deviceState = $derived.by<PushState | null>(() => {
		const { shown } = installing;
		if (shown === null || shown === 'unsupported' || shown === 'ios-needs-install') return shown;
		if (unconfigured) return 'off';
		return shown;
	});

	const pushChip = $derived.by<{ text: string; tone: 'on' | 'off' } | undefined>(() => {
		switch (deviceState) {
			case 'on':
				return { text: 'on', tone: 'on' };
			case 'denied':
				return { text: 'blocked', tone: 'off' };
			case 'off':
				return { text: 'off', tone: 'off' };
			default:
				return undefined; // not read yet, or nothing to switch: no state word
		}
	});

	const pushReads = createPushReads({
		current: () => reading,
		apply: (next) => {
			// "Nothing changed" describes the last tap. A change of state since can only have come from
			// browser settings, which makes it stale.
			if (next.state !== reading?.state) pushNothingChanged = false;
			reading = next;
		},
	});

	async function enablePushFromLobby() {
		if (pushBusy) return;
		pushError = '';
		pushNothingChanged = false;
		if (!vapidPublicKey) {
			pushError = "Push isn't configured on this server yet.";
			return;
		}
		pushBusy = true;
		try {
			await pushReads.change(async () => {
				try {
					reading = await enablePush(vapidPublicKey);
					pushNothingChanged = reading.state === 'off';
					// Saved, so the server has switched the account on.
					if (reading.state === 'on') accountOn = true;
				} catch (e) {
					pushError = turnOnError(e);
					reading = await readPush().catch(() => reading);
				}
			});
		} finally {
			pushBusy = false;
		}
	}

	onMount(() => {
		pushReads.read();
		// Following the recovery steps happens in browser settings, not here, so
		// re-read on the way back — otherwise the row keeps insisting they're
		// blocked after they've allowed us. The permission event covers the
		// same-tab case; the focus/visibility pair covers Safari, which rejects
		// permissions.query for notifications. This reads the browser, not the
		// server, so it costs nothing per fire.
		const unsubscribePermission = onPushPermissionChange(pushReads.read);
		const onVisibility = () => {
			if (document.visibilityState !== 'visible') return;
			install.draw(); // not on focus, which a prompt fires as it closes
			pushReads.read();
		};
		document.addEventListener('visibilitychange', onVisibility);
		window.addEventListener('focus', pushReads.read);
		return () => {
			unsubscribePermission();
			document.removeEventListener('visibilitychange', onVisibility);
			window.removeEventListener('focus', pushReads.read);
		};
	});
</script>

<!-- The bell is the house mark the profile's table rows use, drawn once in
     BellGlyph. Colour comes from the row. -->
{#snippet bellGlyph()}
	<BellGlyph size={16} />
{/snippet}
<!-- Main while it's the host's next move, the gold outline otherwise. `underStart` is the host's, under
     Start: it is centred with it. On its own, as everyone else sees it, it makes no move. -->
{#snippet inviteButton(main: boolean, underStart: boolean)}
	<button
		type="button"
		class="action-btn"
		class:primary={main}
		class:secondary={!main}
		class:not-a-move={!underStart}
		onclick={invite}
	>
		Invite friends
	</button>
{/snippet}
<!-- The flag is a component, not a path drawn here, because the prologue's
     closing stage offers the same item and the two must not drift. -->
{#snippet flagGlyph()}
	<FlagGlyph />
{/snippet}

{#snippet installRow()}
	<InstallRow row={installing.row} onInstall={() => install.tap()} />
{/snippet}

<div class="phase-view lobby">
	{#if error}
		<ErrorText message={error} />
	{/if}

	<!-- ── The one sentence, and the host's button (D4) ───────────────────── -->
	<!-- The heading and who it is waiting on are the table page's; this says what
	     to do about it. Three states, each its own sentence. The rule they state
	     is the book's: once the Prologue starts the seats are fixed (startPrologue
	     refuses a table under two players, and the lobby has no join after it). -->
	<section class="verdict">
		{#if isFacilitator}
			<p class="verdict-text">
				{#if canStart}
					Once the Prologue starts no one else can join, so make sure everyone is here.
				{:else}
					You can start the Prologue once at least one more player has joined.
				{/if}
			</p>
			<!-- Filled is the step's next move (DECISIONS "The square buttons"): a
			     host alone can only invite, so Invite is filled and Start waits,
			     greyed rather than hidden, above it. Once someone has joined,
			     Start is the move and Invite steps down to the outline. Start has its
			     own line and Invite comes under it, always in that order, so neither a
			     player joining nor the table filling moves Start (DECISIONS, "A Play
			     step's final main button is centred"). -->
			<div class="verdict-actions">
				<button class="action-btn primary" onclick={advancePhase} disabled={!canStart || advancing}>
					{advancing ? '…' : 'Start Prologue'}
				</button>
				{#if seatsLeft > 0}{@render inviteButton(!canStart, true)}{/if}
			</div>
		{:else}
			<p class="verdict-text">No one can join once it starts, so chase up anyone missing.</p>
			{#if seatsLeft > 0}
				<div class="verdict-actions">{@render inviteButton(false, false)}</div>
			{/if}
		{/if}
		<!-- The code, for reading out loud; the link carries it too. Gone with
		     the invite once the table is full. The live region announces "Link
		     copied." (the code line inside it never changes, so it stays quiet). -->
		{#if seatsLeft > 0}
			<div class="invite-lines" aria-live="polite">
				<p class="invite-code">Or tell them the code <span class="code">{game.join_code}</span>.</p>
				{#if inviteNote}<p class="invite-note" class:copied={inviteNote.copied}>{inviteNote.text}</p>{/if}
			</div>
		{/if}
	</section>

	<!-- ── The table ───────────────────────────────────────────────────────── -->
	<section class="lobby-table">
		<div class="section-head">
			<h3 class="sub-heading">The table</h3>
			<span class="capacity">{capacityLine}</span>
		</div>
		<TableRoster {players} {members} {currentPlayerID} {waitingPlayerIDs} />
	</section>

	<!-- ── While you wait ──────────────────────────────────────────────────── -->
	<section class="while-you-wait">
		<h3 class="sub-heading">While you wait</h3>

		<!-- The rules live in the Help panel (the header's "?"), so this is an
		     arrow, not a caret: it opens a panel elsewhere, like Tones below.
		     It keeps the deep-gold "?" because it opens the panel that "?"
		     opens (docs/style/components/local-help.md). The subtitle teaches where Help
		     lives. It used to inline the whole HelpContent in a disclosure. -->
		<ChecklistRow
			title="Skim the basic rules"
			subtitle="Also under the ? at the top right."
			glyph="help"
			action="navigate"
			onSelect={onOpenHelp}
		/>

		<ChecklistRow
			title={deviceState === 'ios-needs-install' ? 'Add to your Home Screen' : 'Turn on notifications'}
			subtitle={deviceState === 'ios-needs-install' ? "To hear when it's your move." : 'Moves might be days apart.'}
			glyph={bellGlyph}
			action="expand"
			id="lobby-push-body"
			state={pushChip}
			onOpen={() => install.draw()}
		>
			{#if deviceState === 'on'}
				<p>We'll tell you when it's your move.</p>
			{:else if deviceState === 'ios-needs-install' || deviceState === 'unsupported'}
				<PushHelp need={deviceState} lead={false} />
			{:else if deviceState === 'denied'}
				<PushHelp
					need="denied"
					live
					androidVersion={installing.row.android}
					first={installing.row.place === 'blocked' || installing.row.place === 'installed' ? installRow : undefined}
				/>
			{:else if deviceState === 'off'}
				<div class="push-turn-on">
					<div class="push-words">
						<span>Notifications</span>
						<span class="push-hint">We'll tell you when it's your move.</span>
					</div>
					<button
						type="button"
						class="action-btn primary not-a-move"
						onclick={enablePushFromLobby}
						disabled={pushBusy || accountOn === null}
					>
						{pushBusy ? '…' : 'Turn on'}
					</button>
				</div>
				{#if pushError}
					<ErrorText message={pushError} />
				{:else if pushNothingChanged}
					<p class="muted-text" role="status">Nothing changed. You can try again.</p>
				{/if}
			{/if}
			<!-- Outside the blocks above, so that turning on leaves it in place, its steps open. -->
			{#if installing.row.place === 'row'}{@render installRow()}{/if}
		</ChecklistRow>

		<!-- Tones live in a sheet, so this is an arrow, not a caret (D1). R2:
		     an invitation, not a deadline — the lock is the closing stage's
		     line to deliver, not the lobby's. -->
		<ChecklistRow
			title="Adjust the tone of the game"
			subtitle="Themes to include or avoid."
			glyph={flagGlyph}
			action="navigate"
			onSelect={onOpenTones}
			state={{ text: tonesSetCount > 0 ? `${tonesSetCount} set` : 'none yet', tone: 'neutral' }}
		/>
	</section>
</div>

<style>
	.phase-view {
		position: relative;
		flex: 1;
		display: flex;
		flex-direction: column;
		/* The page's heading sits 8px in from each side (the screen gutter, the same
		   as the Main Event's), so the content does too. 24 above it is the gap
		   between blocks. */
		padding: var(--space-5) var(--layout-gutter) var(--space-4);
		gap: var(--space-5);
		overflow-y: auto;
		min-height: 0;
	}

	/* ── Verdict ──────────────────────────────────────────────────────────── */
	/* The step's words and its buttons, standing on the page where a framed
	   card used to hold them. They come first because they are what someone
	   here can act on; the one filled button is the host's next move. */
	.verdict {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		align-items: flex-start;
	}
	.verdict-text {
		margin: 0;
		font-size: var(--text-body);
		line-height: 1.5;
	}

	/* ── Sections ─────────────────────────────────────────────────────────── */
	.lobby-table,
	.while-you-wait {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}
	.section-head {
		display: flex;
		align-items: baseline;
		flex-wrap: wrap;
		gap: var(--space-2);
	}
	.capacity {
		color: var(--color-text-secondary);
		font-size: var(--text-small);
	}

	/* ── Inviting ─────────────────────────────────────────────────────────── */
	.verdict-actions {
		/* The whole line, so the buttons can sit in its middle. */
		align-self: stretch;
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}
	.invite-lines {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
	}
	.invite-code,
	.invite-note {
		margin: 0;
		font-size: var(--text-small);
	}
	.invite-code {
		color: var(--color-text-secondary);
	}
	/* Six letters picked to be read aloud (no 0/O or 1/I/L), so they're spaced
	   and in the main text colour: the one part of the line to read out. */
	.invite-code .code {
		font-family: var(--font-mono);
		letter-spacing: 0.1em;
		color: var(--color-text);
	}
	/* "Link copied." is the result of pressing Invite, so it takes the success
	   colour. A link shown because the clipboard refused is plain text to copy
	   by hand, and can run long, so it may break. */
	.invite-note {
		color: var(--color-text);
		overflow-wrap: anywhere;
	}
	.invite-note.copied {
		color: var(--color-success);
	}

	/* ── Row bodies ───────────────────────────────────────────────────────── */
	/* Words on the left, the button at the right. */
	.push-turn-on {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
	}
	.push-words {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		min-width: 0;
	}
	.push-hint {
		color: var(--color-text-secondary);
		font-size: var(--text-small);
		line-height: 1.35;
	}
	.push-turn-on .action-btn {
		flex: none;
		align-self: center;
	}
</style>
