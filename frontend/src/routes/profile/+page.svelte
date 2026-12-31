<script lang="ts">
	import '#lib/components/shared/actionButton.css';
	import '#lib/components/shared/modalShell.css';
	import '#lib/components/shared/statusText.css';
	import { goto, preloadCode } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { leaveWithin } from '#lib/boot/leaveWithin.js';
	import { patchProfileSnapshot, readProfileSnapshot, writeProfileSnapshot } from '#lib/sync/pageCache.js';
	import { onDestroy, onMount, tick, untrack } from 'svelte';
	import {
		getMe,
		listMyTables,
		updateMe,
		logout,
		createTable,
		joinTable,
		sendKeyIsSpent,
		changeReminders,
		changeEveryReminders,
		type MuteChange,
		type ReminderChange,
		listPasskeys,
		deletePasskey,
		type Account,
		type MyTable,
		type Passkey,
	} from '#lib/api/index.js';
	import { addPasskey, passkeysSupported, passkeyErrorMessage, passkeyLine, cancelledByPlayer } from '#lib/passkey.js';
	import { groupTables, yourMoveCount } from '#lib/table/tableGroups.js';
	import { setBadge } from '#lib/notifications/appBadge.js';
	import { remindersEnded, tableBell } from '#lib/notifications/tableBell.js';
	import { createMuteWrites, withEveryMute, withMute } from '#lib/notifications/muteWrites.js';
	import { isMuted, mutedTitle } from '#lib/notifications/muteWords.js';
	import { tableTitle } from '#lib/table/tableTitle.js';
	import MuteSheet from '#lib/components/profile/MuteSheet.svelte';
	import EveryMutedLine from '#lib/components/profile/EveryMutedLine.svelte';
	import NotificationsOffLine from '#lib/components/profile/NotificationsOffLine.svelte';
	import NotificationsSection from '#lib/components/profile/NotificationsSection.svelte';
	import PushTestRow from '#lib/components/profile/PushTestRow.svelte';
	import { joinCodeFrom } from '#lib/joinLink.js';
	import { newRequestID } from '#lib/savedText.svelte.js';
	import TableRow from '#lib/components/profile/TableRow.svelte';
	import ArchivedTables from '#lib/components/profile/ArchivedTables.svelte';
	import '#lib/components/profile/groupHeading.css';
	import { TEXT_LIMITS } from '#lib/textLimits.js';
	import CharCounter from '#lib/components/CharCounter.svelte';
	import RetinueSheet from '#lib/components/RetinueSheet.svelte';
	import FeedbackForm from '#lib/components/FeedbackForm.svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { holdInPlace } from '#lib/holdInPlace.js';
	import {
		readPush,
		enablePush,
		disablePush,
		onPushPermissionChange,
		pushReadingAtOnce,
		turnOnError,
		renewPush,
		readPushSoon,
		sendTest,
		checkList,
		readDevice,
		type PushState,
	} from '#lib/notifications/push.js';
	import { createPushTest, listenForTests, pushTestRowShows, type Renewal } from '#lib/notifications/pushTest.js';
	import { browserState, pushDevices, reachable, type PushReading } from '#lib/notifications/pushDevices.js';
	import { createPushReads } from '#lib/notifications/pushReads.js';
	import { install, installScreen } from '#lib/notifications/install.js';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import Notice from '#lib/components/shared/Notice.svelte';

	let me = $state<Account | null>(null);
	let tables = $state<MyTable[]>([]);
	let loading = $state(true);
	// The load's error, kept apart from the actions' (docs/style/errors.md rule 1):
	// cleared only by a read that works, load() or the background refresh of the tables, and
	// drawn where the missing content would be.
	let loadError = $state('');
	// One failed action's message, drawn next to the control that raised it (rule 1). On this
	// page that is just above the control's row, so a control at the foot of a phone screen
	// still has its error on screen.
	// Each action has its own key, so one action's try never clears another's error.
	// Cleared by the next try at that action, and by cancelling its form.
	type ActionKey =
		| 'username'
		| 'email'
		| 'password'
		| 'push'
		| 'mute-every'
		| 'mute-line'
		| 'logout'
		| 'create'
		| 'join'
		| 'passkey-add'
		| `passkey-remove:${number}`
		| `mute:${number}`
		| `restart:${number}`;
	let actionErrors = $state<Partial<Record<ActionKey, string>>>({});
	const muteKey = (gameID: number): ActionKey => `mute:${gameID}`;
	const restartKey = (gameID: number): ActionKey => `restart:${gameID}`;
	const removeKey = (passkeyID: number): ActionKey => `passkey-remove:${passkeyID}`;
	// The line is added above its control and moves it down, so a control at the foot of the
	// screen would be pushed off it. So scroll just enough to show both again, but only when
	// the control was on screen as the answer came: a slow failure must not pull back a player
	// who has scrolled away. Each control (or its row) carries data-action, and its line
	// data-error, with the action's key.
	function failAction(key: ActionKey, message: string) {
		const control = document.querySelector(`[data-action="${key}"]`);
		const box = control?.getBoundingClientRect();
		const onScreen = box !== undefined && box.bottom > 0 && box.top < window.innerHeight;
		actionErrors[key] = message;
		if (!onScreen) return;
		void tick().then(() => {
			const nearest = { block: 'nearest', behavior: 'instant' } as const;
			document.querySelector(`[data-error="${key}"]`)?.scrollIntoView(nearest);
			control?.scrollIntoView(nearest);
		});
	}
	function clearAction(key: ActionKey) {
		delete actionErrors[key];
	}

	let editingUsername = $state(false);
	let usernameDraft = $state('');
	// eslint-disable-next-line @typescript-eslint/no-unused-vars -- parked with saveEmail and the commented-out email row below, until the backend handles email (TODO there)
	let editingEmail = $state(false);
	let emailDraft = $state('');
	let editingPassword = $state(false);
	let passwordDraft = $state('');

	// ── Passkeys ─────────────────────────────────────────────────────────────
	// Null until the list arrives (it loads beside the tables, not before them);
	// stays null if that request fails, and the row says so.
	let passkeys = $state<Passkey[] | null>(null);
	let passkeysFailed = $state(false);
	let passkeyBusy = $state(false);
	// The passkey prompt Add is waiting on, so Cancel can stop the wait when a
	// password manager takes the prompt over and never answers (lib/passkey.ts
	// waitForBrowser). Null whenever Add isn't waiting.
	let passkeyWait = $state<AbortController | null>(null);
	let canMakePasskeys = $state(false);
	// The last way in can't be removed (DECISIONS "Profile lists passkeys; the
	// last way in can't be removed"); the server refuses it too.
	// has_password is read as "=== false" throughout: a profile snapshot cached
	// before passkeys existed has no such field, and that account has a password.
	const lastWayIn = $derived(me?.has_password === false && passkeys !== null && passkeys.length === 1);

	let joinCode = $state('');
	let busy = $state(false);
	let notice = $state('');
	let feedbackOpen = $state(false);

	// ── Table list ───────────────────────────────────────────────────────────
	// Where you're needed, where others are, what's over, what's gone quiet. Each
	// keeps the server's most-recently-joined-first order (lib/table/tableGroups.ts).
	const groups = $derived(groupTables(tables));

	// ── The mute sheet ───────────────────────────────────────────────────────
	// One sheet for the page: over the table whose bell was tapped, or for every
	// table (lib/notifications/muteWrites.ts has the write path).

	// The mute on every table, as the last read or answer had it.
	let everyUntil = $state<string | null>(null);
	/** The same while it runs, else null. */
	const mutedUntil = $derived(isMuted(everyUntil, Date.now()) ? everyUntil : null);

	// `every` says which mute the sheet is for; `gameID` whose bell opened it,
	// null when it was opened from the Notifications section.
	let sheet = $state<{ every: boolean; gameID: number | null } | null>(null);
	const sheetTable = $derived(sheet && !sheet.every ? (tables.find((t) => t.game_id === sheet?.gameID) ?? null) : null);
	// The table's own mute: its sheet is not offered while every table is muted.
	const sheetOwnMute = $derived(
		sheetTable && isMuted(sheetTable.reminder_muted_until, Date.now()) ? sheetTable.reminder_muted_until : null,
	);
	const sheetMute = $derived(sheet?.every ? mutedUntil : sheetOwnMute);
	/** Where a failed change in the open sheet belongs once it is shut: by the control that opened it. */
	const sheetKey = $derived<ActionKey | null>(
		sheet === null ? null : sheet.gameID === null ? 'mute-every' : muteKey(sheet.gameID),
	);
	// A reminder write is out: no other starts, so the buttons that would start one are off.
	let writing = $state(false);
	const muteWrites = createMuteWrites(changeReminders, changeEveryReminders, (out) => (writing = out));

	// The small print (DECISIONS, "Quieter reminders"; the 30 days are
	// Notifications, "Dead tables").
	const DEAD_TABLES_NOTE = 'A table with no moves or chat for 30 days is archived.';
	const MUTE_NOTES = ['When it ends, your reminders start again. Making your move ends it early.', DEAD_TABLES_NOTE];
	const EVERY_NOTES = [
		'When it ends, your reminders start again. Making a move at any table ends it early.',
		DEAD_TABLES_NOTE,
	];

	// A control that is switched off while its write is out, and may be gone once it has worked,
	// would drop a player who was on it to the top of the page. Call before the write. What it
	// returns puts them on `next`, unless they have gone elsewhere since. After a tap this draws
	// no ring: the browser draws one only for someone using the keyboard.
	function holdFocus(control: string, next: string) {
		const held = document.activeElement?.closest(`[data-action="${control}"]`) != null;
		return async () => {
			if (!held) return;
			await tick();
			if (document.activeElement && document.activeElement !== document.body) return;
			document.querySelector<HTMLElement>(next)?.focus({ preventScroll: true });
		};
	}

	async function restartReminders(gameID: number) {
		const putBack = holdFocus(restartKey(gameID), `[data-action="${muteKey(gameID)}"] .bell`);
		await writeReminders(gameID, { restart: true });
		await putBack();
	}

	// The line goes once the mute has ended: its place is taken by the heading under it.
	async function unmuteFromLine() {
		const putBack = holdFocus('mute-line', '[data-action="mute-line"] button, #tables-heading, #join-heading');
		await writeEveryReminders({ unmute: true }, 'mute-line');
		await putBack();
	}

	// Shutting the sheet drops its error, as cancelling a form does.
	function closeMuteSheet() {
		if (sheetKey !== null) clearAction(sheetKey);
		sheet = null;
	}

	// A sheet a bell opened goes once that bell would open the other one.
	function shutStaleSheet() {
		if (sheet && sheet.gameID !== null && sheet.every !== (mutedUntil !== null)) sheet = null;
	}

	// The controls showing a failed change to the mute on every table. A later success ends them all.
	const everyFailed = new SvelteSet<ActionKey>();

	async function writeReminders(gameID: number, change: ReminderChange) {
		const key = 'restart' in change ? restartKey(gameID) : muteKey(gameID);
		clearAction(key);
		everyFailed.delete(key);
		try {
			const answer = await muteWrites.write(gameID, change);
			if (!answer) return;
			const answered = (t: MyTable) => (t.game_id === gameID ? withMute(t, answer.until) : t);
			tables = tables.map(answered);
			// The snapshot too, or coming back to this page paints the row as it was.
			if (me) patchProfileSnapshot(me.id, (stored) => ({ ...stored, tables: stored.tables.map(answered) }));
			if (sheet?.gameID === gameID) sheet = null;
		} catch (e) {
			// A mute's shows in the sheet while it is open, else, like a restart's, on the table's row.
			failAction(key, e instanceof Error ? e.message : 'Could not change reminders for that table.');
		}
	}

	/** Mutes every table, or ends that mute. `key` is the control that asked. */
	async function writeEveryReminders(change: MuteChange, key: ActionKey) {
		clearAction(key);
		try {
			const answer = await muteWrites.writeEvery(change);
			if (!answer) return;
			// The line above "Your tables" may come or go, and on an iPhone the page would jump by its
			// height as the sheet shuts. The control the player used stays put. Unmute on the line
			// itself is the exception: the line goes and the page closes up.
			const settle =
				key === 'mute-line' ? null : holdInPlace(`[data-action="${key}"] ${key === 'mute-every' ? 'button' : '.bell'}`);
			everyUntil = answer.until;
			tables = tables.map(withEveryMute);
			if (me) {
				patchProfileSnapshot(me.id, (stored) => ({
					...stored,
					muted_until: answer.until,
					tables: stored.tables.map(withEveryMute),
				}));
			}
			for (const failed of everyFailed) clearAction(failed);
			everyFailed.clear();
			if (sheet?.every) sheet = null;
			shutStaleSheet();
			if (settle) {
				await tick();
				settle();
			}
		} catch (e) {
			failAction(key, e instanceof Error ? e.message : 'Could not change your reminders.');
			everyFailed.add(key);
		}
	}

	function pickInSheet(change: MuteChange) {
		if (!sheet || !sheetKey) return;
		if (sheet.every) void writeEveryReminders(change, sheetKey);
		else if (sheet.gameID !== null) void writeReminders(sheet.gameID, change);
	}

	// ── Notifications ────────────────────────────────────────────────────────
	// What the server says about the account's devices waits for its own answer, never the stored
	// copy of the account the page paints from (lib/notifications/pushDevices.ts).
	pushDevices.screenOpened();
	let reading = $state<PushReading | null>(pushReadingAtOnce());
	// What the section was drawn from at the tap on "Try again", held until that change is over: the
	// browser has no subscription for a moment, and the section would flash "Off".
	let frozen = $state<PushState | null>(null);
	/** Null until this browser and the account have been read, so the section claims nothing before
	 *  then. */
	const pushState = $derived(frozen ?? browserState(reading, $pushDevices, me?.notifications_on));
	// "Play on the app" (lib/notifications/install.ts): the section waits for its first drawing too, and a return to
	// the page takes a new one.
	install.draw();
	const installing = $derived(installScreen(pushState, me?.vapid_public_key !== '', $install));
	// "Notifications are off", above the tables, while no device can be reached. On a revisit where
	// it showed last time its place is kept, and the bells held back with it, until the answer.
	const reach = $derived(reachable($pushDevices));
	const lineHeld = $derived($pushDevices.pending && pushDevices.lineShowedLast());
	const cutOff = $derived(reach === false || lineHeld);
	$effect(() => {
		if (reach !== null) pushDevices.noteLine(!reach);
	});
	// A tap in the section can bring the line above the tables, or take it away, with its own answer
	// or a later read. An iPhone would jump by the line's height, so the section is held where it is
	// across that one change. A tap that changes nothing up there leaves it armed, so a return to the
	// page with no device change out disarms it (`comeBack`).
	let holdSection = false;
	$effect.pre(() => {
		void cutOff;
		untrack(() => {
			if (!holdSection) return;
			holdSection = false;
			const settle = holdInPlace('[data-section="notifications"]');
			void tick().then(settle);
		});
	});
	// A table that loses its bell loses the bell's sheet and error with it, as in showTables.
	$effect(() => {
		if (!cutOff) return;
		untrack(() => {
			if (sheet && sheet.gameID !== null) sheet = null;
			for (const t of tables) {
				clearAction(muteKey(t.game_id));
				clearAction(restartKey(t.game_id));
			}
			clearAction('mute-line');
		});
	});
	/** The line's tap: the Notifications section, with the focus. */
	function openNotifications() {
		const heading = document.getElementById('notifications');
		heading?.scrollIntoView();
		heading?.focus({ preventScroll: true });
	}
	let pushBusy = $state(false);
	// The last tap on "Turn both on" left the device off: the prompt was closed without an answer.
	let pushNothingChanged = $state(false);

	// Reject if a fetch hangs (e.g. a wedged dev server) so the page can show a
	// retry button instead of a permanent "Loading…".
	function withTimeout<T>(p: Promise<T>, ms = 10000): Promise<T> {
		return Promise.race([
			p,
			new Promise<T>((_, reject) => setTimeout(() => reject(new Error('Timed out loading your profile.')), ms)),
		]);
	}

	// Tracks the values the drafts were last seeded with, so the revalidate
	// pass can tell "untouched" from "the player is typing in this field right
	// now". Seeding from cache makes the page interactive a round trip earlier
	// than it used to be, which is the whole point — but it also means someone
	// can be mid-edit when the network answer lands, and that answer must not
	// overwrite them.
	let seededDrafts = { username: '', email: '' };

	function applyAccount(acct: Account) {
		me = acct;
		if (usernameDraft === seededDrafts.username) usernameDraft = acct.username;
		if (emailDraft === seededDrafts.email) emailDraft = acct.email ?? '';
		seededDrafts = { username: acct.username, email: acct.email ?? '' };
	}

	/** Takes a read of the tables, sent at `sent` (lib/notifications/muteWrites.ts). */
	function showTables(read: { tables: MyTable[]; muted_until: string | null }, sent: number) {
		const settled = muteWrites.settle(read, sent);
		tables = settled.tables;
		everyUntil = settled.muted_until;
		// A reminder error and the sheet belong to a control: once a table has lost it (the bell,
		// or the line that stands in for it when the reminders have ended), so have they. A sheet
		// left chosen would open by itself when the bell came back.
		for (const t of tables) {
			if (!remindersEnded(t, mutedUntil, Date.now(), cutOff)) clearAction(restartKey(t.game_id));
			if (tableBell(t, mutedUntil, Date.now(), cutOff)) continue;
			clearAction(muteKey(t.game_id));
			if (sheet?.gameID === t.game_id) sheet = null;
		}
		if (!mutedUntil) clearAction('mute-line');
		shutStaleSheet();
	}

	async function load() {
		// Paint the tables we last saw before touching the network; the fetch
		// below runs regardless and replaces them. Only on the first load —
		// the visibility/focus refetch below calls this too, and that path
		// already has real content on screen.
		const cached = readProfileSnapshot();
		if (cached && !me) {
			applyAccount(cached.account);
			tables = cached.tables;
			everyUntil = cached.muted_until;
			loading = false;
		} else {
			loading = true;
		}
		try {
			// Both in one round trip rather than two: listMyTables is
			// session-authenticated and needs nothing from the account object, so
			// awaiting getMe first only ever added a hop. Production charges a
			// fixed ~200-480ms per request regardless of what it does, which made
			// that hop the single cheapest thing to delete on this page.
			//
			// listMyTables 401s for a signed-out visitor exactly as getMe returns
			// null, so the redirect below still fires; its rejection is caught
			// here and discarded, because the getMe result is what decides.
			const sent = muteWrites.readSent();
			const tablesPromise = withTimeout(listMyTables()).catch(() => null);
			// Beside the tables, not before them: the passkey row sits at the
			// foot of the page and nothing above it waits on this.
			void loadPasskeys();
			const acct = await withTimeout(getMe());
			if (!acct) {
				// Awaited, so the page is still loading until it is left. Given up on, it counts
				// as a failed load, so a Retry keeps "Loading…" and not the title.
				if (!(await leaveWithin(goto(resolve('/'))))) loadError = 'Could not load your profile.';
				return;
			}
			applyAccount(acct);
			const res = await tablesPromise;
			if (!res) throw new Error('Could not load your tables.');
			showTables(res, sent);
			writeProfileSnapshot({ account: acct, tables, muted_until: everyUntil });
			loadError = '';
			// Only from the fetched list: the cached one painted above may be old.
			void setBadge(yourMoveCount(res.tables));
			// The Notifications section fills in when this lands.
			readPushState();
		} catch (e) {
			loadError = e instanceof Error ? e.message : 'Could not load profile.';
		} finally {
			loading = false;
		}
	}

	onMount(load);

	// SvelteKit scrolls to a #hash only when its element is already on the page,
	// and this page draws its sections only once `loading` clears, so a link
	// such as the retinue's "Enable in your Profile" (#notifications) would land
	// at the top. Scroll to the named section once the sections are in.
	$effect(() => {
		if (loading) return;
		const id = window.location.hash.slice(1);
		if (id) document.getElementById(id)?.scrollIntoView();
	});

	async function loadPasskeys() {
		canMakePasskeys = passkeysSupported();
		try {
			passkeys = (await withTimeout(listPasskeys())).passkeys;
			passkeysFailed = false;
		} catch {
			passkeysFailed = passkeys === null;
		}
	}

	async function doAddPasskey() {
		passkeyBusy = true;
		clearAction('passkey-add');
		notice = '';
		const wait = new AbortController();
		passkeyWait = wait;
		try {
			const added = await addPasskey(wait.signal);
			passkeys = [...(passkeys ?? []), added];
			notice = 'Passkey added.';
		} catch (e) {
			// A cancelled wait ends quietly: the player chose to stop.
			if (!cancelledByPlayer(e, wait.signal)) failAction('passkey-add', passkeyErrorMessage(e, 'add'));
		} finally {
			passkeyWait = null;
			passkeyBusy = false;
		}
	}

	async function doRemovePasskey(p: Passkey) {
		if (lastWayIn) return;
		passkeyBusy = true;
		clearAction(removeKey(p.id));
		notice = '';
		try {
			await deletePasskey(p.id);
			passkeys = (passkeys ?? []).filter((k) => k.id !== p.id);
			notice = 'Passkey removed.';
		} catch (e) {
			failAction(removeKey(p.id), e instanceof Error ? e.message : 'Could not remove the passkey.');
		} finally {
			passkeyBusy = false;
		}
	}

	// ── Preload the table route ──────────────────────────────────────────────
	// Nearly every player here has exactly one active table and is about to
	// tap it, and production's ~400ms request floor plus ~170KB/s transfer
	// puts the table chunk (~97KB gz) at about a second on the tap path. So
	// fetch it as soon as we know they have a table, while they read the
	// rows. One call covers every table: they all share the [id] route. Kit 3's
	// preloadCode takes that route id, not a pathname.
	//
	// Programmatic rather than data-sveltekit-preload-code="viewport" on the
	// links: SvelteKit only registers viewport observers for anchors present
	// when navigation completes, and these rows render after a fetch, so the
	// attribute would silently do nothing on a cold load — the visit that
	// matters. The body's global preload-data="hover" still runs on
	// touchstart, but that is ~100ms before navigation, too late to hide a
	// second of download.
	let tableCodePreloaded = false;
	$effect(() => {
		if (tableCodePreloaded || tables.length === 0) return;
		tableCodePreloaded = true;
		void preloadCode('/table/[id]').catch(() => {
			// Best effort: a failed preload just means the tap pays full price.
		});
	});

	// ── Refresh on return ────────────────────────────────────────────────────
	// The table rows (roster, title, waiting-on, unread) come from one fetch
	// in onMount and have no WebSocket behind them — an account-level socket
	// doesn't exist, and by design: hub presence means "has a table open", so
	// a profile page deliberately counts as offline. Without this, a player
	// who joins your table while you sit here never appears until a reload.
	//
	// Refetch when the player comes back to the page instead of polling. That
	// distinction is a cost constraint, not just taste: Neon free bills awake
	// time against a 100 CU-hr cap and suspends after ~5 idle minutes, so a
	// poll would hold the DB awake for as long as one tab stays open — the
	// same failure the notifications ticker hit in 2026-07 (see
	// adr/PUBLIC_LAUNCH_PLAN.md "Post-deploy finding"). A visibility/focus
	// refetch can only fire when a human is already using the app.
	//
	// visibilitychange covers tab switches; focus covers app switches that
	// leave the tab "visible". They overlap, which the debounce absorbs.
	// ListMyTables is the priciest read we have (N+1: GetPlayersByGame plus a
	// full ComputeWaitState per table), so the floor matters more here than
	// the staleness does.
	const REFRESH_MIN_INTERVAL_MS = 10_000;
	let lastRefreshAt = 0;
	let refreshing = false;

	async function refreshTables() {
		if (refreshing || loading || !me) return;
		const now = Date.now();
		if (now - lastRefreshAt < REFRESH_MIN_INTERVAL_MS) return;
		lastRefreshAt = now;
		refreshing = true;
		try {
			const sent = muteWrites.readSent();
			// The account with the tables: a device turned on or off elsewhere shows here
			// (lib/notifications/pushDevices.ts takes the answer; a failed read leaves the last one).
			void getMe().catch(() => {});
			const res = await withTimeout(listMyTables());
			showTables(res, sent);
			// This read worked, so the load's error is over. It may have been about the account
			// rather than the tables (a cached page, the account read fails, then this one comes):
			// that clears too.
			loadError = '';
		} catch {
			// Leave the rows showing what they already had — a failed
			// background refresh shouldn't replace a working page with an
			// error. The next return to the page tries again.
		} finally {
			refreshing = false;
		}
	}

	// Push state is read from the browser, not the server, so it's free of the
	// debounce and the DB-cost reasoning above — re-read it on every return. (A read
	// that finds a lost subscription does send a request: lib/notifications/pushDevices.ts.)
	// Fixing a block happens in browser settings, i.e. necessarily away from
	// this page; without a re-read the row keeps insisting they're blocked
	// after they've allowed us. permissions.query's change event covers the
	// same-tab case (Chrome's settings bubble doesn't blur the page), and
	// Safari, which rejects that query, is covered by the visibility path.
	// The page's own reads (a failed change makes its own, in deviceFailed): lib/notifications/pushReads.ts has
	// the order they keep with a change, and what a browser that never answers reads as.
	const pushReads = createPushReads({
		current: () => reading,
		apply: (next) => {
			// "Nothing changed" is about the last tap; a later change of state came from elsewhere.
			if (next.state !== reading?.state) pushNothingChanged = false;
			reading = next;
		},
	});

	function readPushState() {
		pushReads.read();
	}

	// A return to the page: a change to the line from here on is not the tap's. The browser's prompt
	// closing is a return too, while the tap is still out.
	function comeBack() {
		if (!pushBusy) holdSection = false;
		void refreshTables();
		readPushState();
	}

	onMount(() => {
		// `load()` is the initial fetch; count it so returning to a
		// just-opened page doesn't immediately refetch.
		lastRefreshAt = Date.now();
		// Read at once, not only when the tables are in: the section stays blank until this lands.
		readPushState();
		const onVisibility = () => {
			if (document.visibilityState === 'visible') {
				install.draw(); // not on focus, which a prompt fires as it closes
				comeBack();
			}
		};
		document.addEventListener('visibilitychange', onVisibility);
		window.addEventListener('focus', comeBack);
		const unsubscribePermission = onPushPermissionChange(readPushState);
		return () => {
			document.removeEventListener('visibilitychange', onVisibility);
			window.removeEventListener('focus', comeBack);
			unsubscribePermission();
		};
	});

	async function saveUsername() {
		clearAction('username');
		notice = '';
		try {
			me = { ...me, ...(await updateMe({ username: usernameDraft.trim() })) };
			editingUsername = false;
		} catch (e) {
			failAction('username', e instanceof Error ? e.message : 'Could not update player name.');
		}
	}
	// eslint-disable-next-line @typescript-eslint/no-unused-vars -- parked with editingEmail and the commented-out email row (see the TODO there)
	async function saveEmail() {
		clearAction('email');
		notice = '';
		try {
			me = { ...me, ...(await updateMe({ email: emailDraft.trim() || null })) };
			editingEmail = false;
		} catch (e) {
			failAction('email', e instanceof Error ? e.message : 'Could not update email.');
		}
	}
	async function savePassword() {
		if (!passwordDraft) return;
		clearAction('password');
		notice = '';
		try {
			const hadPassword = me?.has_password !== false;
			me = { ...me, ...(await updateMe({ password: passwordDraft })) } as Account;
			passwordDraft = '';
			editingPassword = false;
			notice = hadPassword ? 'Password updated.' : 'Password added.';
		} catch (e) {
			failAction('password', e instanceof Error ? e.message : 'Could not update password.');
		}
	}
	// Turning a device on or off. Saving the device also turns the account's
	// notifications on, for an account that once switched them off.
	async function turnOn() {
		const account = me;
		if (!account || pushBusy) return;
		await changeDevice(turnOnError, async () => {
			// enablePush itself, never a toggle: a browser that is already subscribed,
			// on an account that is off, must be saved again, not unsubscribed.
			reading = await enablePush(account.vapid_public_key);
			pushNothingChanged = reading.state === 'off';
			if (reading.state === 'on') {
				me = { ...(me ?? account), notifications_on: true };
				patchProfileSnapshot(account.id, (stored) => ({
					...stored,
					account: { ...stored.account, notifications_on: true },
				}));
			}
		});
	}

	async function turnOff() {
		if (pushBusy) return;
		await changeDevice(
			(e) => (e instanceof Error ? e.message : 'Could not update push notifications.'),
			async () => {
				reading = await disablePush();
			},
		);
	}

	// The two device buttons are in different places, so the keyboard goes with whichever takes
	// over.
	async function changeDevice(message: (e: unknown) => string, change: () => Promise<void>) {
		clearAction('push');
		pushNothingChanged = false;
		pushTest.reset();
		const putBack = holdFocus('push', '[data-action="push"]');
		holdSection = true;
		pushBusy = true;
		try {
			await pushReads.change(async () => {
				try {
					await change();
				} catch (e) {
					await deviceFailed(message(e));
				}
			});
		} finally {
			pushBusy = false;
		}
		await putBack();
	}

	// ── "Not getting them?" ──────────────────────────────────────────────────
	// The page holds it, not the row: the row's body is gone while it is closed, and the service
	// worker's message is listened for from the start (lib/notifications/pushTest.ts).
	const pushTest = createPushTest({
		send: sendTest,
		renew: renewDevice,
		reread: () => void pushDevices.readAccount().catch(() => {}),
		listen: listenForTests,
		newID: newRequestID,
	});
	onDestroy(pushTest.destroy);
	const testList = checkList(readDevice());

	/** The row's "Try again": a change to this device like the two buttons', with the section drawn as
	 *  it was at the tap. A failure is shown in the row, by the button just tapped. */
	async function renewDevice(testID: string): Promise<Renewal> {
		const account = me;
		if (!account || pushBusy) return 'blocked';
		clearAction('push');
		frozen = pushState;
		pushBusy = true;
		let renewal!: Renewal;
		try {
			await pushReads.change(async () => {
				try {
					const done = await renewPush(account.vapid_public_key, account.id, testID, readPushState);
					reading = done.reading ?? reading;
					renewal = done.renewal;
				} catch (e) {
					reading = (await readPushSoon(readPushState).catch(() => null)) ?? reading;
					throw e;
				}
			});
		} finally {
			pushBusy = false;
			frozen = null;
		}
		return renewal;
	}

	$effect(() => {
		const state = installing.shown;
		untrack(() => pushTest.reads(state));
	});
	// A test that finds the server without this device, or a "Try again" that ends, changes what is
	// above the row: the row stays where it is on screen across that.
	$effect.pre(() => {
		void installing.shown;
		void cutOff;
		untrack(() => {
			if (!$pushTest.busy && $pushTest.shows !== 'lost') return;
			const settle = holdInPlace('[data-push-test-row]');
			void tick().then(settle);
		});
	});

	async function deviceFailed(message: string) {
		failAction('push', message);
		// disablePush unsubscribes the browser *before* telling the server,
		// so a failed DELETE leaves the section claiming "On" when this
		// device is already off. Re-read the real state so the control
		// isn't lying while the error explains what didn't happen. The row
		// left on the server is reported again from that reading
		// (lib/notifications/pushDevices.ts).
		reading = await readPush().catch(() => reading);
	}

	async function doLogout() {
		// logout() reports failure now (it used to ignore res.ok entirely, so a
		// failed logout looked exactly like a successful one and navigated away
		// with the session cookie still live). Stay put and say so instead.
		clearAction('logout');
		try {
			await logout();
		} catch (e) {
			failAction('logout', e instanceof Error ? e.message : 'Could not log out.');
			return;
		}
		void goto(resolve('/')); // navigation: nothing follows it
	}
	// The send key of "Create a new table": a tap after a lost answer is answered with the table
	// the first tap made (handler/move_requests.go). Kept through failures; gone once a create is
	// answered, or the page is left or reloaded, either of which lists that table. So a player
	// who means to make a second one after a lost answer gets the first once more, an empty
	// lobby like the one they meant to make (the owner hasn't ruled on this).
	let createKey: string | null = null;

	async function doCreate() {
		busy = true;
		clearAction('create');
		createKey ??= newRequestID();
		try {
			const { game } = await createTable(createKey);
			createKey = null;
			void goto(resolve('/table/[id]', { id: String(game.id) })); // navigation: nothing follows it
		} catch (e) {
			if (sendKeyIsSpent(e)) createKey = null;
			failAction('create', e instanceof Error ? e.message : 'Could not create table.');
			busy = false;
		}
	}
	async function doJoin() {
		const code = joinCodeFrom(joinCode);
		if (!code) return;
		busy = true;
		clearAction('join');
		try {
			const { game } = await joinTable(code);
			void goto(resolve('/table/[id]', { id: String(game.id) })); // navigation: nothing follows it
		} catch (e) {
			failAction('join', e instanceof Error ? e.message : 'Could not join table.');
			busy = false;
		}
	}
</script>

{#if loading}
	<!-- The loading title stands for it (app.html), except on a Retry, beside a failure. -->
	<p class="muted-text" data-page-loading={loadError ? undefined : ''}>Loading…</p>
{:else if !me}
	<div class="load-error">
		<ErrorText message={loadError || 'Could not load your profile.'} />
		<button class="action-btn primary" onclick={load}>Retry</button>
	</div>
{:else}
	<div class="profile">
		<p class="wordmark">Uneasy Lies <span class="the">the</span> Head</p>

		{#if loadError}<ErrorText message={loadError} />{/if}
		{#if notice}<Notice tone="success" live>{notice}</Notice>{/if}

		<!-- "Notifications are off" takes the mute line's place: with no device to reach, a mute
		     quietens nothing. -->
		{#if cutOff}
			<NotificationsOffLine held={lineHeld} onOpen={openNotifications} />
		{:else if mutedUntil}
			<EveryMutedLine
				until={mutedUntil}
				pending={writing}
				error={actionErrors['mute-line']}
				onUnmute={() => void unmuteFromLine()}
			/>
		{/if}

		{#if tables.length > 0}
			<section class="section" aria-labelledby="tables-heading">
				<h2 id="tables-heading" tabindex="-1">Your tables</h2>
				<!-- Keyed, so a refetch leaves an opened Archived group open. -->
				{#each groups as group (group.key)}
					{#if group.key === 'archived'}
						<ArchivedTables heading={group.heading} tables={group.tables} />
					{:else}
						<h3 class="group-heading table-group-type" id={`group-${group.key}`}>{group.heading}</h3>
						<ul class="table-list" aria-labelledby={`group-${group.key}`}>
							{#each group.tables as t (t.game_id)}
								<TableRow
									table={t}
									muteError={sheetKey === muteKey(t.game_id) ? undefined : actionErrors[muteKey(t.game_id)]}
									restartError={actionErrors[restartKey(t.game_id)]}
									pending={writing}
									everyMutedUntil={mutedUntil}
									{cutOff}
									onBell={(table) =>
										(sheet = { every: tableBell(table, mutedUntil)?.everyTable === true, gameID: table.game_id })}
									onRestart={(table) => void restartReminders(table.game_id)}
								/>
							{/each}
						</ul>
					{/if}
				{/each}
			</section>
		{/if}

		<section class="section">
			<h2 id="join-heading" tabindex="-1">Join a table</h2>
			<p class="hint">Have a code or an invite link? Enter it to take a seat.</p>
			{#if actionErrors.join}<div data-error="join"><ErrorText message={actionErrors.join} /></div>{/if}
			<div class="join">
				<!-- Takes a pasted invite link as well as a code, and shows the code it
				     found, so a paste reads as what will be joined. It used to stop at
				     six characters, which cut the old copied invite to "https:". -->
				<input
					class="code-input"
					aria-label="Join code or link"
					placeholder="Join code or link"
					bind:value={joinCode}
					oninput={() => {
						if (joinCode.includes('/join/')) joinCode = joinCodeFrom(joinCode);
					}}
					maxlength={200}
				/>
				<button class="action-btn primary" data-action="join" onclick={doJoin} disabled={busy || !joinCode.trim()}>
					Join
				</button>
			</div>
			{#if actionErrors.create}<div data-error="create"><ErrorText message={actionErrors.create} /></div>{/if}
			<div class="create-row">
				<span class="hint">Hosting a game?</span>
				<button class="action-btn secondary" data-action="create" onclick={doCreate} disabled={busy}>
					Create a new table
				</button>
			</div>
		</section>

		<section class="section" data-section="notifications">
			<h2 id="notifications" tabindex="-1">Notifications</h2>
			{#snippet testRow()}
				<PushTestRow
					view={$pushTest}
					list={testList}
					onSend={() => void pushTest.send()}
					onTryAgain={() => void pushTest.tryAgain()}
					onSaw={pushTest.saw}
					onOpen={pushTest.opened}
				/>
			{/snippet}
			<NotificationsSection
				pushState={installing.shown}
				serverCanPush={me.vapid_public_key !== ''}
				{mutedUntil}
				deviceBusy={pushBusy}
				swapping={frozen !== null}
				test={pushTestRowShows(installing.shown, me.vapid_public_key !== '', $pushTest) ? testRow : undefined}
				nothingChanged={pushNothingChanged}
				deviceError={actionErrors.push}
				muteError={sheetKey === 'mute-every' ? undefined : actionErrors['mute-every']}
				onMute={() => (sheet = { every: true, gameID: null })}
				onTurnOn={() => void turnOn()}
				onTurnOff={() => void turnOff()}
				install={installing.row}
				onInstall={() => install.tap()}
			/>
		</section>

		<section class="section">
			<h2>Account</h2>
			<div class="row">
				<span class="label">Player name</span>
				{#if actionErrors.username}<div class="row-error" data-error="username">
						<ErrorText message={actionErrors.username} />
					</div>{/if}
				{#if editingUsername}
					<input aria-label="Player name" bind:value={usernameDraft} maxlength={TEXT_LIMITS.USERNAME} />
					<CharCounter value={usernameDraft} max={TEXT_LIMITS.USERNAME} />
					<button class="action-btn primary" data-action="username" onclick={saveUsername}>Save</button>
					<button
						class="action-btn secondary"
						onclick={() => {
							editingUsername = false;
							clearAction('username');
							usernameDraft = me?.username ?? '';
						}}
					>
						Cancel
					</button>
				{:else}
					<span>{me.username}</span>
					<button
						class="action-btn secondary"
						aria-label="Edit player name"
						onclick={() => {
							editingUsername = true;
						}}
					>
						Edit
					</button>
				{/if}
			</div>
			<!-- TODO: Hook up backend email handling -->
			<!-- <div class="row">
				<span class="label">Email</span>
				{#if actionErrors.email}<div class="row-error" data-error="email"><ErrorText message={actionErrors.email} /></div>{/if}
				{#if editingEmail}
					<input type="email" aria-label="Email" bind:value={emailDraft} />
					<button class="action-btn primary" data-action="email" onclick={saveEmail}>Save</button>
					<button class="action-btn secondary" onclick={() => { editingEmail = false; clearAction('email'); emailDraft = me?.email ?? ''; }}>Cancel</button>
				{:else}
					<span>{me.email ?? 'Not set. For notifications and password recovery.'}</span>
					<button class="action-btn secondary" aria-label="Edit email" onclick={() => { editingEmail = true; }}>Edit</button>
				{/if}
			</div> -->
			<div class="row">
				<span class="label">Password</span>
				{#if actionErrors.password}<div class="row-error" data-error="password">
						<ErrorText message={actionErrors.password} />
					</div>{/if}
				{#if editingPassword}
					<input
						type="password"
						autocomplete="new-password"
						aria-label="New password"
						bind:value={passwordDraft}
						placeholder={me.has_password === false ? 'Choose a password' : 'Enter a new password'}
					/>
					<button class="action-btn primary" data-action="password" onclick={savePassword} disabled={!passwordDraft}>
						Save
					</button>
					<button
						class="action-btn secondary"
						onclick={() => {
							editingPassword = false;
							clearAction('password');
							passwordDraft = '';
						}}
					>
						Cancel
					</button>
				{:else if me.has_password === false}
					<!-- An account made with a passkey (DECISIONS "Sign up can skip the password"). -->
					<span class="not-set">Not set</span>
					<button
						class="action-btn secondary"
						aria-label="Add a password"
						onclick={() => {
							editingPassword = true;
						}}
					>
						Add
					</button>
				{:else}
					<span class="masked">••••••••</span>
					<button
						class="action-btn secondary"
						aria-label="Edit password"
						onclick={() => {
							editingPassword = true;
						}}
					>
						Edit
					</button>
				{/if}
			</div>
			<div class="row passkey-row">
				<span class="label">Passkeys</span>
				{#if passkeys === null}
					<span class="muted-text small">{passkeysFailed ? 'Could not load your passkeys.' : 'Loading…'}</span>
				{:else}
					{#if passkeys.length > 0}
						<ul class="passkey-list">
							{#each passkeys as p (p.id)}
								<li>
									{#if actionErrors[removeKey(p.id)]}<div class="row-error" data-error={removeKey(p.id)}>
											<ErrorText message={actionErrors[removeKey(p.id)] ?? ''} />
										</div>{/if}
									<span>{passkeyLine(p, new Date())}</span>
									<button
										class="action-btn secondary"
										data-action={removeKey(p.id)}
										aria-label="Remove passkey"
										aria-disabled={lastWayIn || passkeyBusy}
										aria-describedby={lastWayIn ? 'last-way-in' : undefined}
										onclick={() => {
											if (!lastWayIn && !passkeyBusy) void doRemovePasskey(p); /* catches its own errors */
										}}
									>
										Remove
									</button>
								</li>
							{/each}
						</ul>
						{#if lastWayIn}
							<p class="hint" id="last-way-in">This is your only way to log in. Add a password before removing it.</p>
						{/if}
					{/if}
					{#if actionErrors['passkey-add']}<div class="row-error" data-error="passkey-add">
							<ErrorText message={actionErrors['passkey-add']} />
						</div>{/if}
					{#if passkeys.length === 0}
						<span class="not-set">None yet</span>
					{/if}
					{#if canMakePasskeys}
						<button
							class="action-btn secondary"
							data-action="passkey-add"
							onclick={doAddPasskey}
							disabled={passkeyBusy}
						>
							{passkeyBusy ? '…' : 'Add a passkey'}
						</button>
						{#if passkeyWait}
							<button class="action-btn secondary" onclick={() => passkeyWait?.abort()}>Cancel</button>
						{/if}
					{:else}
						<span class="muted-text small">This browser can't make passkeys.</span>
					{/if}
				{/if}
			</div>
		</section>

		<div class="footer-actions">
			{#if actionErrors.logout}<div class="row-error" data-error="logout">
					<ErrorText message={actionErrors.logout} />
				</div>{/if}
			<button class="action-btn primary" onclick={() => (feedbackOpen = true)}>Send feedback</button>
			<button class="action-btn secondary" data-action="logout" onclick={doLogout}>Log out</button>
		</div>
	</div>

	<MuteSheet
		open={sheet !== null && (sheet.every || sheetTable !== null)}
		onClose={closeMuteSheet}
		title={sheetMute ? mutedTitle(sheetMute) : 'Mute reminders'}
		sentence={sheet?.every
			? 'At every table. It stays your move where it is, and pings still reach you.'
			: sheetTable
				? `${tableTitle(sheetTable)}. It stays your move, and pings still reach you.`
				: ''}
		notes={sheet?.every ? EVERY_NOTES : MUTE_NOTES}
		muted={sheetMute !== null}
		pending={writing}
		error={sheetKey ? actionErrors[sheetKey] : undefined}
		onPick={(days) => pickInSheet({ days })}
		onUnmute={() => pickInSheet({ unmute: true })}
	/>

	<RetinueSheet open={feedbackOpen} onClose={() => (feedbackOpen = false)}>
		<div class="feedback-sheet">
			<h3 class="sheet-title">Send feedback</h3>
			<FeedbackForm />
		</div>
	</RetinueSheet>
{/if}

<style>
	/* One phone-width column at every window width (docs/style/layout-widths.md "Layout
	   widths": the column cap is 440, and extra width becomes centring margin).
	   The gutter is ours, not main's (main.flush in +layout.svelte): inside the
	   cap, so the column measures a true 440 at that viewport. There are no
	   boxes on this page. A section is a heading and space; the tables are rows
	   with a line between them; only the controls (inputs, buttons) are drawn
	   as objects. */
	.profile {
		display: flex;
		flex-direction: column;
		gap: var(--space-5);
		max-width: 440px;
		margin: 0 auto;
		padding: 0 var(--space-4) var(--space-5);
	}
	.wordmark {
		text-align: center;
		font-family: var(--font-display);
		text-transform: uppercase;
		letter-spacing: 0.05em;
		font-size: var(--text-title);
		color: var(--color-accent);
	}
	/* The small connecting word is the smallest step that reads at this size. */
	.wordmark .the {
		font-size: var(--text-small);
		letter-spacing: 0.1em;
	}

	.section {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}
	h2 {
		color: var(--color-accent);
		font-size: var(--text-heading);
	}
	.hint {
		color: var(--color-text-secondary);
		font-size: var(--text-small);
	}

	/* ── The table list ─────────────────────────────────────────────────────
	   A small heading and a rule per group, then the rows (TableRow). The rule
	   under the heading doubles as the line above the group's first row. */
	.group-heading {
		margin-top: var(--space-4);
		padding-bottom: var(--space-1);
		border-bottom: 1px solid var(--color-border);
	}
	h2 + .group-heading {
		margin-top: var(--space-1);
	}
	.table-list {
		list-style: none;
	}

	/* ── Controls ───────────────────────────────────────────────────────── */
	/* A control standing on the page: the raised surface and the neutral control
	   border. 16px type, because iOS Safari zooms the page when a focused input
	   is set smaller. */
	input {
		min-height: var(--size-tap);
		padding: 0 var(--space-3);
		font-family: inherit;
		font-size: var(--text-body);
		color: var(--color-text);
		background: var(--color-surface);
		border: 1px solid var(--color-border-control);
		border-radius: var(--radius-control);
	}
	input:focus {
		outline: 2px solid var(--color-you);
		outline-offset: 2px;
	}
	input::placeholder {
		color: var(--color-text-faint);
	}
	.join {
		display: flex;
		gap: var(--space-2);
	}
	.join input {
		flex: 1;
		min-width: 0;
	}
	.code-input {
		letter-spacing: 0.15em;
		text-transform: uppercase;
	}
	/* "Create a new table" is a secondary button, set under the join row, so Join
	   is the only filled button on the page. */
	.create-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: var(--space-2);
		padding-top: var(--space-2);
	}

	/* ── Account: label, value, control, a line between ─────────────────── */
	.row {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: var(--space-2);
		padding: var(--space-2) 0;
		border-bottom: 1px solid var(--color-border);
	}
	.row:last-child {
		border-bottom: none;
	}
	/* The field label sits on its own line so the value and its buttons get the
	   full width instead of cramping. */
	.label {
		width: 100%;
		color: var(--color-text-secondary);
		font-size: var(--text-small);
	}
	.masked {
		letter-spacing: 0.15em;
		color: var(--color-text-secondary);
	}
	.not-set {
		color: var(--color-text-secondary);
	}
	/* One line per passkey: its dates, then Remove. The list takes the row's
	   full width, so Add a passkey sits on a line of its own beneath it. */
	.passkey-list {
		list-style: none;
		flex: 1 1 100%;
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}
	.passkey-list li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
	}
	.passkey-list li span {
		flex: 1;
		min-width: 0;
	}
	.passkey-row .hint,
	.row-error {
		flex: 1 1 100%;
	}
	.row input {
		flex: 1;
		min-width: 0;
	}
	.row span:not(.label) {
		flex: 1;
		min-width: 0;
	}
	/* Renders in place of .profile, so it carries the same gutter: main.flush no
	   longer supplies one. */
	.load-error {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: var(--space-4);
		max-width: 440px;
		margin: 0 auto;
		padding: var(--space-6) var(--space-4) 0;
	}
	.footer-actions {
		display: flex;
		justify-content: center;
		gap: var(--space-3);
		flex-wrap: wrap;
	}
</style>
