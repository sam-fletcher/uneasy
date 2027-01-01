// tableLoad.svelte.ts — how the table page gets its table: the socket, the loads it runs (and what
// each writes, in order), the saved copy painted before the first, the account check, and the
// report that the table is on screen.

import {
	getActiveRollForGame,
	getActiveScene,
	getFullRecord,
	getGameState,
	getMe,
	getVisibleSecrets,
	listAssets,
	listBankedDice,
	listPlans,
	listPlanTokens,
	touchActivity,
	type Account,
	type RowState,
} from '#lib/api/index.js';
import { reconnectResync, type ChatFeedContext } from '#lib/chat/chatFeed.js';
import type { LoadReason, WatchGate } from '#lib/motion/watchGate.js';
import { ownMove } from '#lib/motion/ownMove.js';
import type { PrologueTable } from '#lib/prologue/table.svelte.js';
import { adoptProjected, type LatestWins } from '#lib/record/projectedRankings.js';
import type { createRollSheet } from '#lib/roll/rollSheet.svelte.js';
import type { createRollsSeen } from '#lib/roll/rollsSeen.svelte.js';
import { announceResync, createConnection, type LoadOutcome } from '#lib/sync/ws.js';
import { HAND_OFF_MAX_MS, within } from '#lib/sync/handOff.js';
import { publishConnection, setConnectionDown } from '#lib/sync/connectionStatus.svelte.js';
import { readTableSnapshot, writeTableSnapshot } from '#lib/sync/pageCache.js';
import { applySnapshot, captureSnapshot, type TableData } from '#lib/table/tableData.svelte.js';
import { trackTableUse, type TableUse } from '#lib/table/tableUse.js';
import type { AssetNewsState } from '#lib/assets/assetNewsState.svelte.js';
import type { createMuteMarks } from '#lib/notifications/muteMarks.js';
import type { createSeenDots } from '#lib/table/seenDots.svelte.js';
import { readEndgame, startEditableRead, startListRead, startResync, syncActiveRoll } from './ws-handlers';
import type { createTableLink } from './wsContext.svelte';

export interface TableLoadDeps {
	gameID: () => string;
	table: TableData;
	link: ReturnType<typeof createTableLink>;
	chatFeed: ChatFeedContext;
	prologue: PrologueTable;
	projectedGuard: LatestWins;
	rollSheet: Pick<ReturnType<typeof createRollSheet>, 'held' | 'restore'>;
	rollsSeen: Pick<ReturnType<typeof createRollsSeen>, 'memory' | 'restore' | 'load' | 'reread'>;
	motion: WatchGate;
	assetNews: Pick<AssetNewsState, 'refresh'>;
	muteMarks: ReturnType<typeof createMuteMarks>;
	dots: Pick<ReturnType<typeof createSeenDots>, 'landMarkers' | 'rereadSeenMarkers'>;
	/** The visitor is signed out. Resolves once the page has been left, or given up on. */
	signIn: () => Promise<unknown>;
	/** The account has no seat at this table. Resolves as `signIn` does. */
	noSeat: () => Promise<unknown>;
}

export function createTableLoad(deps: TableLoadDeps) {
	const { table, link, chatFeed, prologue, projectedGuard, rollSheet, rollsSeen, motion, assetNews, muteMarks, dots } =
		deps;
	// Load errors only — the reason the page has no data, or stale data. It is
	// sticky (it explains an empty screen), it renders under the header where
	// the missing content would be, and it is cleared *only* by a successful
	// load. Action failures get their own state next to the control that
	// raised them; they must never land here. See adr/ERROR_HANDLING_PLAN.md:
	// this used to be one variable for both, so the resync clear below wiped
	// action errors seconds after they appeared, and action errors rendered
	// under the header — behind whichever modal had raised them.
	let loadError = $state('');
	let loading = $state(true);

	// The first load's row state, for the title alone. `rowState` waits for that load's second round of reads
	// (so a war's panel is drawn whole), but the title bar is on screen as soon as `game` is, and would read a
	// plain "Row 4" meanwhile. Gives way to any `rowState` that names a step, and is dropped once a load lands.
	let firstRowState = $state<RowState | null>(null);

	// vapidPublicKey is fetched once here (from getMe, alongside the rest of
	// `start`'s auth check) and handed to LobbyView, which owns the rest of
	// the push-enable flow (its own pushState/dismissal/enable logic).
	let vapidPublicKey = $state('');
	let accountNotificationsOn = $state<boolean | null>(null);

	let disconnect: (() => void) | null = null;
	// Reports input to the server over the socket, so a reminder for a table in
	// use is skipped (tableUse.ts).
	let tableUse: TableUse | null = null;

	// Whether the connection is down is not drawn by the table page: the strip lives at the
	// very top of the screen, in +layout.svelte, and reads it from
	// #lib/sync/connectionStatus. `start` publishes into it (onStatus and the retry)
	// and the page clears it in onDestroy.

	// ── Data loading ──────────────────────────────────────────────────────────
	// Flips true the first time loadGameState completes. Past that point the
	// page is showing real state and a failed refresh must stay silent — see
	// the catch below. Deliberately not $state: nothing renders off it.
	let gameStateLoaded = false;
	// The same moment, as state for the player row: its own chip is centred only
	// once the chips' marks are the server's (a clock arrives after the players
	// do, and would widen a chip under a scroll already set).
	let tableSettled = $state(false);

	// Set by askAccount when the account check answers, so every resync can match
	// us against the roster it just fetched. Not $state: only currentPlayerID,
	// derived from it below, is ever rendered.
	let me: Account | null = null;

	// The in-flight getMe() call, started in `start` alongside the WebSocket so
	// the two run concurrently rather than back to back. loadGameState awaits
	// THIS rather than reading `me`, because the resync fires from ws.onopen and
	// can therefore win the race against getMe: reading a still-null `me` there
	// would leave the seat unresolved and bounce the player to /profile.
	// Not $state: awaited, never rendered.
	let mePromise: Promise<Account | null> | null = null;

	// A check that failed is forgotten, so the next resync asks again. Held on
	// to, it would fail that resync and every one after it, and the table would
	// stay unfilled until a reload. Whatever only needs the account is set here,
	// so a later try sets it as the first would have.
	function askAccount(): Promise<Account | null> {
		const asked = getMe().then((account) => {
			if (account) {
				me = account;
				vapidPublicKey = account.vapid_public_key;
				accountNotificationsOn = account.notifications_on;
			}
			return account;
		});
		mePromise = asked;
		asked.catch(() => {
			if (mePromise === asked) mePromise = null;
		});
		return asked;
	}

	// ── Snapshot (stale-while-revalidate) ────────────────────────────────────
	// The stores that hold what the data object doesn't (#lib/table/tableData).
	const snapshotStores = { prologue, chatFeed, rollSheet, rollsSeen };

	// Resolves true when the snapshot landed, false when it didn't, and null when a load
	// started after it had landed first. It never rejects, because a failed background
	// refresh must leave the page showing what it already had; but the connection still
	// has to hear about the failure, because it decides from it whether the table is live
	// and whether to load again. So only createConnection calls this: anything else that
	// wants a load asks it, with `link.resync`.
	// `why` says whether a change this read brings may move on screen: a catch-up (the first
	// load, a reconnect, the closing's resync after a refused action) arrives still; a `live`
	// one (a phase change the player is watching) doesn't (#lib/motion/watchGate).
	async function loadGameState(why: LoadReason = 'catch-up'): Promise<LoadOutcome> {
		// A phase change after this tab's own move: the move lasts until it is read, however long.
		if (why === 'live') ownMove.liveRead(motion.holding);
		const landed = motion.load(why);
		// Anything still held is older than what this read brings, so it goes first: applied after,
		// it would put the older state back. (What waits for a read ahead is dropped instead: this read
		// brings the row state and the wars with it.) After the gate, so a catch-up's flush arrives still.
		link.handOff.supersede();
		const ticket = link.resyncOrder.send();
		try {
			// One parallel round in place of four sequential ones. These fetches
			// are mutually independent; the old code awaited them in series only
			// because the guards below read `data.game.phase`, which made them
			// look dependent. Production carries a fixed ~390ms per-request cost
			// (measured against /healthz, which touches no DB and still takes that
			// long), so four serial hops burned ~1.6s before a single query ran.
			//
			// Failure semantics are preserved exactly. Game state and assets still
			// reject the load — the page cannot render without them, and their
			// rejection lands in the catch below. Secrets and chat stay
			// best-effort, caught individually so neither can take the table down
			// with it.
			//
			// listAssets is now unconditional: its old guard named all five phases,
			// so it was a tautology. getVisibleSecrets used to be skipped in lobby
			// and no longer is — that costs one cheap empty response in the single
			// phase nobody is waiting on, and saves a round trip in every other.
			// ListVisibleSecretsForGame has no phase gate and returns [] when there
			// is nothing visible.
			// Take a number before the read, so a WS refetch asked for while this is
			// out (a plan prepared, an update landing) outranks it: see
			// #lib/record/projectedRankings.
			const projectedSeq = projectedGuard.next();
			// Each list a read replaces whole takes a ticket as its read goes out, and lands it where it
			// assigns, so what changed the list since is not undone (#lib/sync/listReads).
			const landAssets = startListRead(link.ctx, 'assets');
			const landSecrets = startListRead(link.ctx, 'secrets');
			const landEditable = startEditableRead(link.ctx);
			const activitySent = muteMarks.loadSent();
			const [data, assetData, secretData] = await Promise.all([
				getGameState(deps.gameID()),
				listAssets(deps.gameID()),
				getVisibleSecrets(deps.gameID()).catch(() => null),
				// Chat is available in every phase, so it resyncs unconditionally.
				// reconnectResync (Chat Overhaul Phase 2b) does the right thing for
				// both the very first load (never answered → full initial fetch) and
				// every reconnect after that (live mode: cheap `after` fetch;
				// history mode: only what was edited or deleted — "Return to now"
				// fetches what is new on demand). This runs on every (re)connect per createConnection's
				// contract, so it must never refetch the whole feed.
				reconnectResync(chatFeed).catch(() => {
					/* the chat does not take the table down with it, and tries again by itself */
				}),
				// Beside the posts, so a roll's line is drawn right the first time. Never rejects, and waits
				// no longer than FIRST_PAINT_WAIT_MS.
				rollsSeen.load(),
			]);

			// Two loads can finish in the wrong order. One whose first answers come after a newer one's have
			// landed stands down here: the older would put its game, roster and laws back, and its second round
			// below takes the plans, the scene and the roll from any load still out, so one that then failed
			// would drop the newer one's (#lib/sync/resyncOrder). Judged against the newest that landed, so a newer
			// one that fails its first round changes nothing.
			if (!link.resyncOrder.landRound(ticket)) return null;
			table.game = data.game;
			if (!gameStateLoaded) firstRowState = data.row_state ?? null;
			table.secretRevisableUntil = data.secret_revisable_until ?? null;
			// Newer by claims_made than what a turn event already told us, or the first we hold.
			if (data.prologue_round_state) prologue.rounds.apply(data.prologue_round_state);
			// The asset dots (#lib/assets/assetNewsState). Read once the phase is known, so
			// a load or a PhaseChanged into the Main Event asks, and the Prologue
			// does not. Best effort and never rejects, so it is not awaited.
			void assetNews.refresh();
			table.players = data.players;
			if (data.tone_topics) table.toneTopics = data.tone_topics;
			if (data.rankings) table.rankings = data.rankings;
			// undefined = that read failed or the server predates the field: keep
			// what we have. null = no update is ahead.
			adoptProjected(projectedGuard, projectedSeq, data.projected_rankings, (board) => {
				table.projectedRankings = board;
			});
			if (data.laws) table.laws = data.laws;
			if (data.treaties) table.treaties = data.treaties;
			if (data.rumors) table.rumors = data.rumors;
			if (data.truths) table.truths = data.truths;
			landEditable(data.record_editable);
			// Assign-only, for the same reason as player_activity below: the
			// payload is best-effort, and a resync that lost that one query
			// shouldn't blank the dots.
			if (data.laws_rumors_seen) dots.landMarkers(data.laws_rumors_seen);
			// Who is online is the socket's to say (PresenceSnapshot), not this read's, so it is carried
			// over: a load on an open socket hears no new snapshot until someone joins or leaves. A new
			// socket is sent one, held until its load is in.
			// eslint-disable-next-line svelte/prefer-svelte-reactivity -- read once, on the next line
			const online = new Set(table.members.filter((m) => m.online).map((m) => m.id));
			table.members = data.players.map((p) => ({ id: p.id, display_name: p.display_name, online: online.has(p.id) }));
			// Assign-only: the payload is best-effort server-side, and a resync
			// that lost the one query shouldn't blank a header line that was
			// already correct.
			if (data.player_activity) table.playerActivity = muteMarks.settle(data.player_activity, activitySent);
			// A phase with no row state (the endgame, a row not begun) answers "none": an older resync that is
			// still waiting must not write its row state over that.
			if (!(data.game.phase === 'main_event' && data.game.current_row > 0)) link.resyncOrder.landNoRow(ticket);

			// Resolve our seat from whichever roster just arrived, rather than
			// only from the one `start` happened to see. A first load that
			// failed never reaches here, so without this a player who stayed on
			// the page (see `start`) would sit at a table the app didn't know
			// they were sitting at even after a later resync succeeded.
			// Assign-only, never clear: a mid-game roster that somehow omits us
			// is not a reason to pull the seat out from under a live session.
			// Until `start` has `me`, wait on the check in flight: a resync that
			// beats getMe home must not read null and silently lose the seat.
			// With none in flight, because that check failed, ask again.
			const account = me ?? (await (mePromise ?? askAccount()));
			const seat = account ? data.players.find((p) => p.account_id === account.id) : undefined;
			if (seat) table.currentPlayerID = seat.id;

			// Assigned here, once every fetch in the round above has landed, rather
			// than from inside the individual promise callbacks. Keeping the
			// original assignment order matters: a derived that reads assets and
			// secrets together must never observe one updated without the other —
			// that is the shape of the asset.taken bug that froze reactivity.
			landAssets(assetData.assets);
			// null means the secrets fetch failed and was tolerated; leave whatever
			// is already on screen rather than blanking it.
			landSecrets(secretData?.secrets ?? null);

			// Public record, plans, active roll, and active scene only matter
			// in main_event.
			if (data.game.phase === 'main_event' && data.game.current_row > 0) {
				// As the reads of the plans and the scene go out, so that one sent before them cannot
				// land on top of what they say.
				const landResync = startResync(link.ctx, link.handOff.flush);
				// A war's hold or a delay vote has more to read first (a tab that was away comes back to one):
				// that goes on the page with the row state, so it opens drawn whole (lib/sync/stepReadAhead.ts).
				// Waited for no longer than a hand-off waits: the other reads here must not be held up by it.
				const warsRead = data.row_state && link.readAhead.current?.(data.row_state);
				const warsAhead = warsRead ? within(warsRead, HAND_OFF_MAX_MS, link.after) : null;
				const landRecord = startListRead(link.ctx, 'recordRows');
				const landTokens = startListRead(link.ctx, 'planTokens');
				const landBanked = startListRead(link.ctx, 'bankedDice');
				const [recordData, , plansData, tokensData, sceneData, bankedData, writeWars] = await Promise.all([
					getFullRecord(deps.gameID()),
					// Installs the roll itself, guarded against the live roll events
					// and fetches it races — see syncActiveRoll.
					syncActiveRoll(link.ctx, getActiveRollForGame(deps.gameID())),
					listPlans(deps.gameID()),
					listPlanTokens(deps.gameID()).catch(() => null),
					getActiveScene(deps.gameID()).catch(() => null),
					listBankedDice(deps.gameID()).catch(() => null),
					warsAhead,
				]);
				landRecord(recordData.rows);
				// A failed read of either assigns nothing: it must not wipe the list (#lib/sync/listReads).
				landTokens(tokensData?.tokens ?? null);
				writeWars?.();
				// Not over a newer resync's, nor over a live row state that came after this read went out
				// (#lib/sync/resyncOrder): the wait for the wars above is what lets them overtake it.
				if (link.resyncOrder.landRow(ticket)) table.rowState = data.row_state ?? null;
				landBanked(bankedData?.dice ?? null);
				// Last: it writes the plans and the scene, then lets go of anything still waiting.
				landResync(plansData.plans, sceneData);
			} else if (data.game.phase === 'shake_up' || data.game.phase === 'ended') {
				// The endgame has no scene, just the current shake-up roll
				// (getActiveRollForGame is shake-up-aware), the now-static Public
				// Record (rows 1-13 are frozen from here on — one fetch, no
				// polling) and the plans, which the record's entries are named
				// from. Shake-up rolls never enter the voting stage, so
				// activeRollVotes is left alone here — ShakeUpView passes
				// DiceRollPanel a literal empty votes array.
				// Parallel for the same reason as the round above: these are
				// independent, and serialising them cost an extra ~390ms hop in the
				// endgame. The record and the plans are tolerated, so their failing
				// still leaves the roll on screen. The roll is not: it is what the Shake-Up turns on,
				// and a failed read of it that was swallowed left a first load with no
				// roll, nothing said and no second try (the events only patch a roll
				// that is already on screen). Failing here keeps what the page holds,
				// and the connection tries the whole load again, as it does for the
				// plans in the Main Event above.
				await readEndgame(
					link.ctx,
					() => syncActiveRoll(link.ctx, getActiveRollForGame(deps.gameID()), { votes: false }),
					() => getFullRecord(deps.gameID()),
				);
			}

			// Every loadGameState after the first (a reconnect, a tab made visible again, a phase change,
			// the closing's own resync after a refused action) tells the Prologue
			// to read its own claims, hands and slot ANYs again: events missed while the socket was
			// away left it nothing to react to, and the round store above moved only the round.
			// Not on the first load: the view's own mount reads then.
			const wasLoaded = gameStateLoaded;
			gameStateLoaded = true;
			tableSettled = true;
			firstRowState = null;
			// Opening the table is use, reported once it has loaded with a seat
			// (the endpoint 403s a non-member), whichever try that took. Only in a
			// visible tab: a browser restoring its tabs loads the background ones
			// too, and nobody has seen those.
			if (!wasLoaded && table.currentPlayerID !== null && document.visibilityState === 'visible') pingActivity();
			if (wasLoaded && data.game.phase === 'prologue') prologue.events.resync();
			// Panels that hold state of their own read it again (a war's panel), for the same reason.
			if (wasLoaded) announceResync();
			// Written on success only, so a failed refresh never overwrites a
			// good snapshot with a partial one.
			writeTableSnapshot(deps.gameID(), captureSnapshot(table, snapshotStores));
			// A resync that reached here has replaced every field it owns, so
			// whatever the banner was complaining about is moot. Clearing on
			// success rather than on entry means a *failed* resync leaves the
			// previous message up instead of blanking it mid-flight.
			// Safe to clear unconditionally now that only load failures live
			// here — this line used to erase action errors too, seconds after
			// the player raised them.
			loadError = '';
			return true;
		} catch (e) {
			// Only the initial load may raise the banner. This function runs on
			// every WS (re)connect — including the reconnect a returning player
			// triggers by making the tab visible (see ws.ts's onVisibility). If
			// the server was redeployed or the machine slept while the tab sat
			// in the background, the first fetch over a dead pooled connection
			// fails with a bare "Failed to fetch" even though the socket just
			// opened fine and the very next resync will succeed. A failed
			// background refresh must leave the page showing what it already
			// had — the same call profile/+page.svelte's refreshTables makes.
			if (!gameStateLoaded) {
				loadError = e instanceof Error ? e.message : 'Could not load game state.';
			}
			// Quiet on screen, but not to the connection: it closes this socket
			// and resyncs again at the growing backoff, rather than keeping a live
			// socket over a board that never refreshed.
			return false;
		} finally {
			landed();
		}
	}

	// ── Activity heartbeat ────────────────────────────────────────────────────
	// Tells the server this player has the table on screen, which is what the
	// Retinue header's "last here 3h ago" reads, and what a turn reminder falls
	// back on to skip a table in use. Only foreground events fire it — a load in a
	// visible tab, and a tab becoming visible — because the whole point is to mean
	// something a socket connection doesn't: a tab left open on a phone in a
	// drawer stays connected for days, and would otherwise report as present.
	//
	// Throttled here as well as server-side (playerActivityThrottle, one hour).
	// The server one is what makes the value honest; this one just avoids a
	// request per tab switch, which on a phone is a lot of requests to have
	// the server decline.
	const ACTIVITY_MIN_GAP_MS = 5 * 60_000;
	let lastActivityPing = 0;
	function pingActivity() {
		const now = Date.now();
		if (now - lastActivityPing < ACTIVITY_MIN_GAP_MS) return;
		lastActivityPing = now;
		// Fire-and-forget by design: this is observational, and a failure must
		// never surface as an error banner over the game.
		void touchActivity(deps.gameID(), Intl.DateTimeFormat().resolvedOptions().timeZone).catch(() => {});
	}

	// Only foreground events report use: see `pingActivity`.
	function listenForUse() {
		const onVisible = () => {
			if (document.visibilityState === 'visible') pingActivity();
		};
		document.addEventListener('visibilitychange', onVisible);
		return () => document.removeEventListener('visibilitychange', onVisible);
	}

	/** The page has mounted: paint what is saved, then connect. */
	async function start() {
		// Before the first await: opening the table is itself use.
		tableUse = trackTableUse();
		try {
			// Paint last-known state before touching the network. The load below
			// runs regardless and overwrites all of it — this only decides
			// whether the player watches a spinner for a second or looks at
			// their table while it refreshes.
			//
			// `loading` is what gates the whole render, so clearing it here is
			// the entire point. `gameStateLoaded` is deliberately NOT set: it
			// governs error reporting, and a snapshot is not evidence that the
			// server can still be reached, so a failed first load must still
			// raise its banner — over the stale content, which is honest.
			const cached = readTableSnapshot(deps.gameID());
			if (cached) {
				applySnapshot(table, snapshotStores, cached);
				loading = false;
			}

			// getMe and the WebSocket handshake are independent — the upgrade
			// carries the session cookie and needs nothing from the account object
			// — so they run concurrently, saving one ~390ms round trip off the
			// front of every table load.
			const asked = askAccount();
			// A move's messages arrive as one frame and are applied together (lib/sync/handOff.ts).
			const conn = createConnection(deps.gameID(), (msg) => link.handOff.receive([msg]), loadGameState, {
				onBatch: link.handOff.receive,
				onOpen: (send) => tableUse?.connected(send),
				onStatus: (status) => setConnectionDown(status === 'down'),
				onForeground: () => {
					void dots.rereadSeenMarkers();
					void assetNews.refresh();
					rollsSeen.reread();
				},
			});
			disconnect = conn.disconnect;
			link.connected(conn.resync);
			publishConnection(() => void conn.retryNow());

			if (!(await asked)) {
				// Stop the socket retrying against a page we are leaving. Opening it
				// before the auth check is what buys the overlap; the server rejects
				// the upgrade for a signed-out visitor, and without this the backoff
				// would keep reconnecting after the redirect.
				disconnect();
				await deps.signIn();
				return;
			}
			// createConnection (above) runs loadGameState on every (re)connect —
			// including this initial one — and buffers any events that arrive
			// during the fetch so we never miss a transition. Await `ready` so the
			// seat it resolves is available below.
			await conn.ready;

			// `ready` resolves through a `.finally`, so it settles whether that
			// first resync succeeded or failed — deliberately, so a failed
			// fetch can't leave the socket frozen. The cost is that an
			// unresolved seat here is ambiguous: it means either "no seat at
			// this table" or "the fetch never landed". Only the first is
			// grounds for sending someone away. Reading the second as one
			// bounced players to /profile over a transient blip — exactly what
			// a dead pooled connection after a redeploy produces — and it
			// looked random, because reopening the tab usually worked. The
			// catch in loadGameState has already put the reason on screen;
			// stay put and let the next resync repair it.
			if (!gameStateLoaded) return;

			if (table.currentPlayerID === null) {
				await deps.noSeat();
			}
		} catch (e) {
			loadError = e instanceof Error ? e.message : 'Could not load table.';
		} finally {
			loading = false;
		}
	}

	return {
		get loading() {
			return loading;
		},
		get loadError() {
			return loadError;
		},
		get firstRowState() {
			return firstRowState;
		},
		get tableSettled() {
			return tableSettled;
		},
		get vapidPublicKey() {
			return vapidPublicKey;
		},
		get accountNotificationsOn() {
			return accountNotificationsOn;
		},
		set accountNotificationsOn(v) {
			accountNotificationsOn = v;
		},
		listenForUse,
		start,
		/** One load of the table. The connection runs it: anything else asks, with `link.resync`. */
		load: loadGameState,
		disconnect() {
			disconnect?.();
		},
		stopUse() {
			tableUse?.stop();
		},
	};
}
