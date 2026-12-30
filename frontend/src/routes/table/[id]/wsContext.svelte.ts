// wsContext.svelte.ts — what stands between the table page's socket and its data: the WSContext the
// dispatcher (./ws-handlers) reads and writes, the hand-off every frame goes through, which of two
// resyncs may write what, and the reads that refresh one part of the table.

import { createResyncOrder } from '#lib/sync/resyncOrder.js';
import { createHandOff } from '#lib/sync/handOff.js';
import type { ReadAheadSlot } from '#lib/sync/handOffContext.js';
import { listAssets, listPlanTokens } from '#lib/api/index.js';
import type { WSMessage } from '#lib/sync/ws.js';
import type { LoadReason } from '#lib/motion/watchGate.js';
import type { ChatFeedContext } from '#lib/chat/chatFeed.js';
import type { PrologueTable } from '#lib/prologue/table.svelte.js';
import type { LatestWins } from '#lib/record/projectedRankings.js';
import type { TableData, TableLive } from '#lib/table/tableData.svelte.js';
import type { TypingWho } from '#lib/table/tableHeader.js';
import type { createRollSheet } from '#lib/roll/rollSheet.svelte.js';
import type { createToneSheet } from '#lib/tones/toneSheet.svelte.js';
import { handleWSMessage, markWrites, readActiveScene, readPlans, startListRead, type WSContext } from './ws-handlers';

export interface TableLinkDeps {
	gameID: () => string;
	table: TableData;
	live: TableLive;
	chatFeed: ChatFeedContext;
	prologue: PrologueTable;
	projectedGuard: LatestWins;
	rollSheet: Pick<ReturnType<typeof createRollSheet>, 'resolved' | 'dice' | 'linePosted' | 'waiting'>;
	toneSheet: Pick<ReturnType<typeof createToneSheet>, 'writes' | 'refresh'>;
	/** Filled by the Main Event's view with what a row state needs read before it is drawn. */
	readAhead: ReadAheadSlot;
	/** Hears every message applied. */
	applied: (msg: WSMessage) => void;
}

/** Gives `target` an accessor of its own for every field of `source`, so `markWrites` can wrap one.
 *  The type says what the runtime does: a field `WSContext` names that neither object has fails the
 *  type check where the context is built. */
function mirror<R extends object, S extends object>(target: R, source: S): R & S {
	for (const key of Object.keys(source) as (keyof S)[]) {
		Object.defineProperty(target, key, {
			configurable: true,
			enumerable: true,
			get: () => source[key],
			set: (v: S[keyof S]) => {
				source[key] = v;
			},
		});
	}
	return target as R & S;
}

/** Runs `before` with each value written to `key`, ahead of the write. */
function onWrite<T extends object, K extends keyof T>(target: T, key: K, before: (value: T[K]) => void) {
	const was = Object.getOwnPropertyDescriptor(target, key)!;
	Object.defineProperty(target, key, {
		...was,
		set(value: T[K]) {
			before(value);
			was.set!(value);
		},
	});
}

export function createTableLink(deps: TableLinkDeps) {
	const { table, live, rollSheet, toneSheet, readAhead } = deps;
	// Shared by reference with the socket's handlers, which change them in place.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- nothing draws from it: `typingWho` is what is drawn
	const typingMap = new Map<number, TypingWho>();
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- timers, which nothing draws
	const typingTimeouts = new Map<number, ReturnType<typeof setTimeout>>();
	// Which of two resyncs out at once may write what: the newest to have landed wins, and a live row state
	// outranks a resync sent before it (#lib/sync/resyncOrder).
	const resyncOrder = createResyncOrder();
	// Asks the connection for a load of the table, which it asks again until one lands (#lib/sync/ws). Set
	// with the connection (`connected`); before then its first load is still to come.
	let resync: (why?: LoadReason) => void = () => {};

	const own = {
		get gameID() {
			return deps.gameID();
		},
		loadGameState: (why?: LoadReason) => resync(why),
		landRead: (read: Parameters<WSContext['landRead']>[0]) => handOff.read(read),
		typingMap,
		typingTimeouts,
		get toneWrites() {
			return toneSheet.writes;
		},
		refreshTone: (topicID: number) => toneSheet.refresh(topicID),
		prologue: deps.prologue,
		projectedGuard: deps.projectedGuard,
		chatFeed: deps.chatFeed,
		rollPosted: (rollID: number, planID: number | null, postID: number, rollerID?: number) =>
			rollSheet.linePosted(rollID, planID, postID, rollerID),
		rollWaiting: (w: Parameters<WSContext['rollWaiting']>[0]) => rollSheet.waiting(w && { roll: w.roll, dice: w.dice }),
	};
	// The socket's view of the data. A load and a restore write `table` directly, past the three
	// setters below.
	const ctx: WSContext = mirror(mirror(own, table), live);
	// The socket's own write: a resync still out read the row state before it (#lib/sync/resyncOrder).
	onWrite(ctx, 'rowState', () => resyncOrder.rowWritten());
	// Every way a roll reaches the page comes through here, so a result is held before it is drawn.
	onWrite(ctx, 'activeRoll', (v) => {
		if (v) rollSheet.resolved(v);
	});
	onWrite(ctx, 'activeRollDice', (v) => {
		if (table.activeRoll) rollSheet.dice(table.activeRoll.id, v);
	});
	// The socket's writes to these lists say so to their reads; a read's own assignment does not (#lib/sync/listReads).
	markWrites(ctx, ['assets', 'recordRows']);

	function applyWSMessage(msg: WSMessage) {
		handleWSMessage(ctx, msg);
		deps.applied(msg);
	}

	// Counts the hand-offs that replaced the step: the Main Event opens each new one at its top.
	let newSteps = $state(0);

	// Every frame from the socket goes through here (a move's messages arrive as one, ADR-010, and are applied
	// in one run), and every read of the plans, the scene or the wars: a read that would take the step on
	// screen away waits for the row state that brings the next, so the two are drawn in one frame
	// (#lib/sync/handOff).
	const after = (ms: number, fn: () => void) => {
		const timer = setTimeout(fn, ms);
		return () => clearTimeout(timer);
	};
	const handOff = createHandOff({
		view: () => ({
			phase: table.game?.phase ?? null,
			rowState: table.rowState,
			turnSceneID: table.activeScene?.kind === 'turn' ? table.activeScene.id : null,
			plans: table.plans,
			viewerID: table.currentPlayerID,
		}),
		apply: applyWSMessage,
		readAhead: (next, frame) => readAhead.current?.(next, frame) ?? null,
		newStep: () => newSteps++,
		after,
	});

	async function refreshActiveScene() {
		if (!table.game || table.game.phase !== 'main_event') {
			table.activeScene = null;
			table.activeScenePeers = [];
			return;
		}
		await readActiveScene(ctx);
	}

	/** Re-fetches the plan list and tokens. Passed to MainEventView as
	 *  onPlansChanged; preparing a plan also places a token, so the grid pips
	 *  must stay in sync with the plan list. */
	async function refreshPlans() {
		// A failed read may hide the player's own move, and nothing else is coming for it: load the table,
		// once however many of the reads fail.
		let asked = false;
		const reload = () => {
			if (asked) return;
			asked = true;
			resync();
		};
		try {
			// Also refetch assets: many plan actions mutate assets (festivity
			// introduces/takes peers, war seizes, duels/demands break marginalia),
			// but asset deltas otherwise arrive only over the WebSocket. Pulling
			// them here means the actor's own screen (retinue, peer lists) reflects
			// the change even if the socket is momentarily down — plans alone left
			// it stale until a reload.
			// The assets come on their own: the plans don't wait for them, and the answer is judged in the
			// tick that assigns it (#lib/sync/listReads). The tokens come with the plans, so the prepare
			// screen's eligibility key changes once, not twice. A failed read assigns nothing.
			const landAssets = startListRead(ctx, 'assets');
			void listAssets(deps.gameID())
				.then((d) => landAssets(d.assets))
				.catch(reload);
			const landTokens = startListRead(ctx, 'planTokens');
			const [landPlans, tokensData] = await Promise.all([
				readPlans(ctx),
				listPlanTokens(deps.gameID()).catch(() => null),
			]);
			landTokens(tokensData?.tokens ?? null);
			// Last, and by the gate: the list may have to wait for the row state, and the
			// tokens don't (#lib/sync/handOff).
			landPlans();
		} catch {
			reload();
		}
	}

	return {
		ctx,
		handOff,
		/** The hand-off's timer, for a load that waits on the wars no longer than it does. */
		after,
		resyncOrder,
		readAhead,
		typingTimeouts,
		get newSteps() {
			return newSteps;
		},
		/** The connection is made: a load is asked of it from now on. */
		connected(load: (why?: LoadReason) => void) {
			resync = load;
		},
		resync: (why?: LoadReason) => resync(why),
		refreshActiveScene,
		refreshPlans,
	};
}
