// rollSheet.svelte.ts — which roll's sheet the table page holds, when it shows, and when Play is
// covered (DECISIONS "The roll's sheet", "Who sees it, and when").
//
// A resolved plan roll the player hasn't seen is HELD from the moment the page learns of it, before
// the page draws it. The held roll either falls by itself (the player was looking at Play) or waits
// behind "See the roll".
//
// Play is covered only while a held roll's dice haven't fallen AND something is really in front of
// Play or Play is away: the roll sheet is on screen, or another sheet is over Play, or Play isn't
// showing. So nothing has to remember to uncover it: a sheet that never opens, throws or is taken
// down leaves Play as it was.
//
// The sheet keeps its own copy of the roll and dice, since the page's roll moves on while a player
// is still watching.
//
// A Shake-Up roll has no plan and is its roller's alone (owner, 2026-12-28): it is held only for
// them, and only as it lands in front of them, so it falls by itself or not at all. Nothing waits for
// anyone: it is never queued behind another sheet, nothing is kept for a later visit, and anyone else
// reaches it by its line in the chat, with the dice already down.

import type { DiceRoll, DiceRollDie, PlanType, ShakeUpNext } from '#lib/api/index.js';

/** What the store of seen rolls says (lib/roll/rollsSeen): 'asking' until a list has named the roll. */
export type SeenState = 'seen' | 'revealed' | 'unseen' | 'asking';

/** The part of that store the sheet uses. `reveal` shows the result on this page only; `mark` tells
 *  the server the player has seen the roll. */
export interface SeenStore {
	state(rollID: number): SeenState;
	reveal(rollID: number): void;
	mark(rollID: number): void;
}

export interface HeldRoll {
	roll: DiceRoll;
	dice: DiceRollDie[];
	/** Of a Shake-Up roll: what followed it. */
	shake_up_next?: ShakeUpNext;
}

export interface RollSheetState {
	id: number;
	/** null while it is being fetched (opened from its line). */
	roll: DiceRoll | null;
	dice: DiceRollDie[] | null;
	/** What followed a Shake-Up roll; null until the server has said, and for a plan's. */
	next: ShakeUpNext | null;
	/** Falls by itself once on screen; otherwise it waits behind "See the roll". */
	live: boolean;
	/** The player opened it from its line in the chat: it shows wherever they are. */
	asked: boolean;
	/** It has been on screen, so it stays until it is closed. */
	opened: boolean;
	/** Its dice have begun to shake here. */
	started: boolean;
	/** The dice are down. */
	down: boolean;
	/** Opened from its line, and the roll couldn't be read. */
	failed: boolean;
}

export interface RollSheetDeps {
	seen: SeenStore;
	viewerID: () => number | null;
	/** Rolls closed on this visit, which never open by themselves again (lib/sync/pageCache). */
	closed: Set<number>;
	/** The plan's kind, or undefined when the page doesn't know the plan. */
	planType: (planID: number) => PlanType | undefined;
	/** Whether a change made now is one the player is watching (lib/motion/watchGate). */
	watching: () => boolean;
	playShown: () => boolean;
	/** Another sheet is over the Play column. */
	sheetOverPlay: () => boolean;
	typingOnPlay: () => boolean;
	fetchRoll: (rollID: number) => Promise<HeldRoll>;
	closeOtherSheets: () => void;
	/** Holds the chips and Play's badge as they are; the returned function lets them change. */
	holdClocks: () => () => void;
}

/** The longest the chips, or the chat's lines, are held while one roll's dice fall, whatever becomes
 *  of its sheet. */
export const CLOCK_HOLD_MAX_MS = 20_000;

/** The longest the chat waits for the dice after a roll's line, which comes of the same request. */
export const CHAT_WAIT_MS = 2_000;

/** Newest by when they were resolved, as the server picks the roll that waits. */
function newer(a: DiceRoll, b: DiceRoll): boolean {
	const [at, bt] = [Date.parse(a.resolved_at ?? ''), Date.parse(b.resolved_at ?? '')];
	if (!Number.isNaN(at) && !Number.isNaN(bt) && at !== bt) return at > bt;
	return a.id > b.id;
}

export function createRollSheet(deps: RollSheetDeps) {
	let front = $state.raw<RollSheetState | null>(null);
	/** The front roll's id again, in a plain variable. A sheet being torn down reads state as it was
	 *  before whatever took it down, so only this tells it that its roll has gone. */
	let frontID: number | null = null;
	/** A newer roll that landed while the front one was on screen: it opens when that one closes. */
	let queued = $state.raw<HeldRoll | null>(null);
	/** A roll that landed while one is on screen, its dice not yet read. */
	let queuedRoll: DiceRoll | null = null;
	/** The roll whose sheet is in the document now. */
	let shownID = $state<number | null>(null);

	/** The roll whose line the chat is holding everything after, and that line's post. */
	let chatHold = $state.raw<{ rollID: number; postID: number } | null>(null);
	let chatTimer: ReturnType<typeof setTimeout> | undefined;
	/** Lets the chat's lines through: all of them, or only if they wait on `rollID`. */
	function releaseChat(rollID?: number) {
		if (!chatHold || (rollID != null && chatHold.rollID !== rollID)) return;
		clearTimeout(chatTimer);
		chatHold = null;
	}

	/** Sets how much longer the chat's hold may last. */
	function limitChat(ms: number) {
		clearTimeout(chatTimer);
		chatTimer = setTimeout(releaseChat, ms);
	}

	/** The only writer of the front roll: as one goes, or another takes its place, the chat's hold for
	 *  it ends. One that is taken to fall here lengthens its hold, which lapses soon otherwise. */
	function setFront(next: RollSheetState | null) {
		if (front && front.id !== next?.id) releaseChat(front.id);
		if (next?.live && next.id !== front?.id && chatHold?.rollID === next.id) limitChat(CLOCK_HOLD_MAX_MS);
		front = next;
		frontID = next?.id ?? null;
	}

	let releaseClocks: (() => void) | null = null;
	let clockTimer: ReturnType<typeof setTimeout> | undefined;

	function holdClocks() {
		freeClocks();
		releaseClocks = deps.holdClocks();
		clockTimer = setTimeout(freeClocks, CLOCK_HOLD_MAX_MS);
	}
	function freeClocks() {
		clearTimeout(clockTimer);
		releaseClocks?.();
		releaseClocks = null;
	}

	function knownSeen(rollID: number): boolean {
		if (deps.closed.has(rollID)) return true;
		const state = deps.seen.state(rollID);
		return state === 'seen' || state === 'revealed';
	}

	/** Whether a roll that lands now would be watched as it lands. */
	function watched(): boolean {
		return deps.watching() && deps.playShown() && !deps.sheetOverPlay() && !deps.typingOnPlay();
	}

	const fresh = (id: number, held: HeldRoll | null, more: Partial<RollSheetState> = {}): RollSheetState => ({
		id,
		roll: held?.roll ?? null,
		dice: held?.dice ?? null,
		next: null,
		live: false,
		asked: false,
		opened: false,
		started: false,
		down: false,
		failed: false,
		...more,
	});

	/** The front roll has been on screen, or was asked for: nothing replaces it but the player. */
	const kept = () => front != null && (front.opened || front.asked);

	/** Takes a roll that has just landed, with its dice where they are in hand. */
	function hold(roll: DiceRoll, dice: DiceRollDie[] | null) {
		if (front?.id === roll.id || queuedRoll?.id === roll.id || queued?.roll.id === roll.id) return;
		if (kept()) {
			// A Shake-Up roll never waits: its line in the chat keeps the result back until it is seen.
			if (roll.is_shake_up) return;
			const behind = queued?.roll ?? queuedRoll ?? front?.roll;
			if (behind && !newer(roll, behind)) return;
			queuedRoll = dice ? null : roll;
			queued = dice ? { roll, dice } : null;
			return;
		}
		if (front?.roll && !newer(roll, front.roll)) return;
		const live = watched();
		setFront(fresh(roll.id, null, { roll, dice, live }));
		if (live) holdClocks();
		else freeClocks();
	}

	/** Asks what followed a Shake-Up roll, beside its fall: the sheet's "Next, …" sentence and button
	 *  do without it until it is here, and for good if the read fails. */
	function readNext(rollID: number) {
		deps.fetchRoll(rollID).then(
			(got) => {
				if (front?.id === rollID && got.shake_up_next) setFront({ ...front, next: got.shake_up_next });
			},
			() => {},
		);
	}

	/** The front sheet is done with: a newer roll that waited takes its place. */
	function advance(done: number) {
		freeClocks();
		const waits = queued && queued.roll.id !== done && !knownSeen(queued.roll.id) ? queued : null;
		setFront(waits ? fresh(waits.roll.id, waits) : null);
		queued = null;
		queuedRoll = null;
	}

	function drop() {
		if (front?.roll?.is_shake_up) return;
		freeClocks();
		queued = null;
		queuedRoll = null;
		if (front && !front.asked) setFront(null);
	}

	function fail() {
		freeClocks();
		queued = null;
		queuedRoll = null;
		setFront(null);
		shownID = null;
	}

	return {
		get state() {
			return front;
		},
		/** Whether the front roll's sheet should be on screen. */
		get show() {
			if (!front) return false;
			if (front.asked || front.opened) return true;
			return front.dice != null && deps.playShown() && !deps.sheetOverPlay() && !deps.typingOnPlay();
		},
		/** The post after which the chat is to draw nothing of other people's yet, or null. */
		get chatAfter() {
			return chatHold?.postID ?? null;
		},
		releaseChat: () => releaseChat(),

		/**
		 * A roll's line has just arrived live. It comes before anything the roll caused, and before
		 * the page hears of the roll, so this is where the chat's hold begins: if the dice are about
		 * to fall on this page.
		 */
		linePosted(rollID: number, planID: number | null, postID: number, rollerID?: number) {
			// A Shake-Up roll's line has no plan, and only the roller's own dice fall here.
			const type = planID != null ? deps.planType(planID) : rollerID === deps.viewerID() ? null : undefined;
			if (chatHold || type === undefined || type === 'propose_duel' || knownSeen(rollID)) return;
			const taken = front?.id === rollID;
			if (!(taken ? front?.live && !front.down : watched())) return;
			chatHold = { rollID, postID };
			// Short until the dice are taken to fall here: whatever keeps them away, the chat goes on.
			limitChat(taken ? CLOCK_HOLD_MAX_MS : CHAT_WAIT_MS);
		},

		/** Whether Play is to be neither drawn nor reachable. */
		get covered() {
			const unfallen = (front != null && !front.down) || queued != null;
			return unfallen && (shownID != null || deps.sheetOverPlay() || !deps.playShown());
		},

		/**
		 * The page is about to hold `roll` as its current one. Takes it if it is a plan's resolved roll,
		 * not a duel's, that isn't known to be seen, or the viewer's own Shake-Up roll landing in front
		 * of them. Its dice follow (`dice`).
		 */
		resolved(roll: DiceRoll) {
			if (roll.result == null || roll.unread) return;
			if (roll.is_shake_up) {
				if (roll.actor_id !== deps.viewerID() || front?.id === roll.id || knownSeen(roll.id) || !watched()) return;
				hold(roll, null);
				if (front?.id === roll.id) readNext(roll.id);
				return;
			}
			if (roll.plan_id == null) return;
			const type = deps.planType(roll.plan_id);
			if (type !== undefined && type !== 'propose_duel' && !knownSeen(roll.id)) hold(roll, null);
		},

		/** The dice the page holds for roll `rollID`, assigned with it. */
		dice(rollID: number, dice: DiceRollDie[]) {
			if (front?.id === rollID && !front.dice && front.roll?.result != null) setFront({ ...front, dice });
			if (queuedRoll?.id === rollID) {
				queued = { roll: queuedRoll, dice };
				queuedRoll = null;
			}
		},

		/**
		 * What the server says is waiting for this player, read with the table (GET /rolls/active).
		 * null: nothing is, so a roll held and not yet on screen is dropped (seen on another device, or
		 * its plan has closed). undefined: the server didn't say.
		 */
		waiting(answer: HeldRoll | null | undefined) {
			if (answer === undefined) return;
			const held = answer && !knownSeen(answer.roll.id) ? answer : null;
			if (!held) {
				queued = null;
				queuedRoll = null;
				if (front && !kept()) {
					freeClocks();
					setFront(null);
				}
				return;
			}
			if (front?.id === held.roll.id) {
				setFront({ ...front, roll: front.roll ?? held.roll, dice: front.dice ?? held.dice });
				queued = null;
				queuedRoll = null;
				return;
			}
			if (!kept()) {
				// The server's newest stands, whatever was held and not shown.
				setFront(null);
				queued = null;
				queuedRoll = null;
			}
			hold(held.roll, held.dice);
		},

		/**
		 * Opens a roll's sheet from its line in the chat. Safe to call twice and while a sheet is up: a
		 * sheet on another roll swaps to this one. A roll swapped out after it fell is seen; a plan's
		 * that hadn't comes back when this one closes, if it is still the newest.
		 */
		open(rollID: number) {
			if (front?.id === rollID) {
				if (!kept()) deps.closeOtherSheets();
				// Asked for, so seeing it on another device no longer closes it here.
				if (!front.asked) setFront({ ...front, asked: true });
				return;
			}
			deps.closeOtherSheets();
			let behind = queued;
			if (front?.roll && front.dice) {
				if (front.down) {
					deps.closed.add(front.id);
					deps.seen.mark(front.id);
				} else if (!front.roll.is_shake_up && (!behind || newer(front.roll, behind.roll))) {
					behind = { roll: front.roll, dice: front.dice };
				}
			}
			freeClocks();
			const inHand = behind?.roll.id === rollID ? behind : null;
			if (inHand) behind = null;
			queued = behind;
			queuedRoll = null;
			setFront(fresh(rollID, inHand, { asked: true, down: knownSeen(rollID) }));

			// "Newest only": what waits behind an asked roll is only ever one newer than it.
			const prune = (roll: DiceRoll) => {
				if (queued && !newer(queued.roll, roll)) queued = null;
			};
			if (inHand) return;
			deps.fetchRoll(rollID).then(
				(got) => {
					if (front?.id !== rollID) return;
					// Another player's Shake-Up roll is nothing to guess at: its dice are down.
					const theirs = got.roll.is_shake_up && got.roll.actor_id !== deps.viewerID();
					setFront({
						...front,
						roll: got.roll,
						dice: got.dice,
						next: got.shake_up_next ?? null,
						down: front.down || theirs,
					});
					prune(got.roll);
				},
				() => {
					if (front?.id === rollID) setFront({ ...front, failed: true });
				},
			);
		},

		/** The front roll's sheet has entered the document, or left it. */
		onScreen(rollID: number, on: boolean) {
			if (on) {
				shownID = rollID;
				if (front?.id === rollID && !front.opened) setFront({ ...front, opened: true });
			} else if (shownID === rollID) {
				shownID = null;
			}
		},

		/** The front roll's dice have landed. A card leaving the page mid-fall says so too: once its roll
		 *  has been closed or swapped out, it writes nothing, or it would put that roll back. */
		down(rollID: number) {
			if (frontID !== rollID || !front || front.down) return;
			deps.seen.reveal(rollID);
			setFront({ ...front, down: true });
			freeClocks();
			releaseChat(rollID);
		},

		/** The player closed the sheet, which counts as seeing the roll. */
		close() {
			const closing = front;
			if (!closing) return;
			// A roll that never loaded was never seen.
			if (!closing.dice) return advance(closing.id);
			deps.closed.add(closing.id);
			try {
				// Before the sheet goes, so a focus the chat moves on the mark stays where it put it.
				deps.seen.mark(closing.id);
			} finally {
				advance(closing.id);
			}
		},

		/** The front roll's dice have begun to shake. */
		started(rollID: number) {
			if (front?.id === rollID && !front.started) setFront({ ...front, started: true });
		},

		/**
		 * A roll this player has since seen on another device, with its dice not started here, stops
		 * waiting. The page calls this as the store of seen rolls changes. One asked for stays.
		 */
		forgetSeen() {
			const elsewhere = (id: number) => deps.seen.state(id) === 'seen';
			if (queued && elsewhere(queued.roll.id)) queued = null;
			if (!front || front.asked || front.started || front.down || !elsewhere(front.id)) return;
			advance(front.id);
		},

		/** The table has left the Main Event: no plan's roll waits, though a sheet the player asked for
		 *  stays, as does a Shake-Up roll's, which the Shake-Up itself threw. */
		drop,
		/** The sheet threw: take it all down, so it can't be in the way. */
		fail,

		/** What a cached table paint needs to come up covered. */
		held(): HeldRoll | null {
			if (queued) return queued;
			if (!front?.roll || !front.dice || front.down || front.asked || front.roll.is_shake_up) return null;
			return { roll: front.roll, dice: front.dice };
		},
		restore(held: HeldRoll | null) {
			if (held && !front && !knownSeen(held.roll.id)) setFront(fresh(held.roll.id, held));
		},
		destroy() {
			freeClocks();
			releaseChat();
		},
	};
}
