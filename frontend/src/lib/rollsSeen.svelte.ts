// rollsSeen.svelte.ts — which rolls' dice this player has seen, as the chat's roll line and the roll's
// sheet ask it (DECISIONS "The roll's sheet", "Who sees it, and when"). The line keeps a result back until
// the player has seen the dice, and showing one and then taking it away is the worst it could do. So:
//
//   - a seen roll never goes back to unseen. A list answering late, or one that still names a roll marked
//     since, changes nothing on screen, and no read needs a number. (Dice down on this page, `reveal`, is
//     the one thing forgotten with the page.);
//   - nothing is inferred from a list not naming a roll. The server names both kinds, so a roll resolved
//     after a read went out is in neither, and is never taken for a seen one.
//
// And no roll is kept back with nothing to press for longer than a few seconds, whatever becomes of the
// reads: a roll no list has named by then is unseen, which offers the sheet and which a later list can
// still turn into seen.
//
// Showing a result and marking it seen are two moments. The dice fall by themselves for a player looking at
// Play, so dice down (`reveal`) shows the result on this page only, and closing the sheet (`mark`) is what
// tells the server, and so their other devices: a table left open on a laptop must not mark a roll that
// the player's phone would then never show.

import { SvelteSet } from 'svelte/reactivity';
import { getRollsSeen, markRollSeen } from '#lib/api/rolls.js';
import { retryOnce } from '#lib/retryOnce.js';

export type RollState =
	/** The server has it as seen, or will: the line says the result, and the sheet opens with the dice down. */
	| 'seen'
	/** The dice have fallen on this page and the sheet isn't closed yet: as `seen`, but not yet marked. */
	| 'revealed'
	/** Not seen: the line keeps the result back and offers the sheet. A failed read says this too, and so
	 *  does a roll no list has named in ASKING_MS, so that no result is kept back with no way to it. */
	| 'unseen'
	/** No list has named it yet: kept back, with nothing to press, for ASKING_MS at most. */
	| 'asking';

/** What `memory` holds, for the page cache: a table come back to draws its lines as it left them. */
export interface RollsSeenMemory {
	seen: ReadonlySet<number>;
	unseen: ReadonlySet<number>;
}

export interface RollsSeenApi {
	list: typeof getRollsSeen;
	mark: typeof markRollSeen;
}

export interface RollsSeen {
	state(rollID: number): RollState;
	/** The table's load, the first and every one after a reconnect. Resolves once the list has answered or
	 *  failed, or after FIRST_PAINT_WAIT_MS, and never rejects: the page draws with or without it. */
	load(): Promise<void>;
	/** The rolls the chat is drawing: reads the list again for one that no answer has named (a new roll). */
	ask(rollIDs: readonly number[]): void;
	/** The player came back to a live page: another device may have marked one. */
	reread(): void;
	/** The dice are down. Sends nothing. */
	reveal(rollID: number): void;
	/** The sheet was closed: seen here at once, and then on the server. */
	mark(rollID: number): void;
	/** Hears every mark, a roll already seen included: the sheet's closing, which the line it was opened
	 *  from can't otherwise know of. Returns the way to stop hearing. */
	onMarked(listener: (rollID: number) => void): () => void;
	readonly memory: RollsSeenMemory;
	restore(memory: RollsSeenMemory): void;
	destroy(): void;
}

/** How long a load of the table waits for the list. It goes out beside the load's other reads, so a list
 *  that answers in their time costs nothing, and a slow one delays the page by less than this. */
export const FIRST_PAINT_WAIT_MS = 1000;
/** How long after a failed read or mark it is tried once more. */
export const TRY_AGAIN_MS = 3000;
/** How long a roll the chat asked about may stay 'asking'. */
export const ASKING_MS = 5000;

export function createRollsSeen(
	gameID: () => string | number,
	api: RollsSeenApi = { list: getRollsSeen, mark: markRollSeen },
): RollsSeen {
	const seen = new SvelteSet<number>();
	const revealed = new SvelteSet<number>();
	const unseen = new SvelteSet<number>();
	/** The last read failed. */
	let failed = $state(false);
	let gone = false;

	// The rolls a read has been sent for, so that one is asked about once however often it is drawn.
	const asked = new SvelteSet<number>();
	// Marks the server hasn't taken, and those on their way.
	const unsent = new SvelteSet<number>();
	const sending = new SvelteSet<number>();
	const waits = new SvelteSet<ReturnType<typeof setTimeout>>();
	const listeners = new SvelteSet<(rollID: number) => void>();

	const retryRead = retryOnce(() => void read(), TRY_AGAIN_MS);
	const retryMarks = retryOnce(() => sendMarks(), TRY_AGAIN_MS);

	async function read(): Promise<void> {
		try {
			const answer = await api.list(gameID());
			if (gone) return;
			for (const id of answer.seen_roll_ids) seen.add(id);
			for (const id of answer.unseen_roll_ids) unseen.add(id);
			failed = false;
			retryRead.succeeded();
			// Seen here and not there: a mark that never landed, and that a page before this one may have
			// forgotten. It goes again; the server takes a repeat as nothing.
			const lost = answer.unseen_roll_ids.filter((id) => seen.has(id));
			if (lost.length === 0) return;
			for (const id of lost) unsent.add(id);
			sendMarksNow();
		} catch {
			if (gone) return;
			failed = true;
			retryRead.failed();
		}
	}

	/** A read for an outside reason, with its one retry whole again. */
	function readNow(): Promise<void> {
		retryRead.fresh();
		return read();
	}

	function sendMarks(): void {
		for (const id of unsent) {
			if (sending.has(id)) continue;
			sending.add(id);
			api.mark(gameID(), id).then(
				() => {
					sending.delete(id);
					unsent.delete(id);
					if (unsent.size === 0) retryMarks.succeeded();
				},
				() => {
					sending.delete(id);
					retryMarks.failed();
				},
			);
		}
	}

	function sendMarksNow(): void {
		retryMarks.fresh();
		sendMarks();
	}

	return {
		state(rollID) {
			if (seen.has(rollID)) return 'seen';
			if (revealed.has(rollID)) return 'revealed';
			return unseen.has(rollID) || failed ? 'unseen' : 'asking';
		},
		load() {
			sendMarksNow();
			const done = readNow();
			return new Promise((resolve) => {
				const timer = setTimeout(resolve, FIRST_PAINT_WAIT_MS);
				void done.finally(() => {
					clearTimeout(timer);
					resolve();
				});
			});
		},
		ask(rollIDs) {
			const news = rollIDs.filter((id) => !seen.has(id) && !unseen.has(id) && !asked.has(id));
			if (news.length === 0) return;
			for (const id of news) asked.add(id);
			void readNow();
			const wait = setTimeout(() => {
				waits.delete(wait);
				// `seen` wins over this wherever a list has named it since.
				for (const id of news) unseen.add(id);
			}, ASKING_MS);
			waits.add(wait);
		},
		reread() {
			sendMarksNow();
			// For the rolls held here a read can only say "seen" of an unseen one; a new roll is asked about as it
			// is drawn. So with none unseen, and none that failed, there is nothing to ask for.
			if (failed || [...unseen].some((id) => !seen.has(id))) void readNow();
		},
		reveal(rollID) {
			revealed.add(rollID);
		},
		mark(rollID) {
			if (!seen.has(rollID)) {
				seen.add(rollID);
				unsent.add(rollID);
				sendMarksNow();
			}
			for (const listener of listeners) listener(rollID);
		},
		onMarked(listener) {
			listeners.add(listener);
			return () => void listeners.delete(listener);
		},
		get memory() {
			return { seen, unseen };
		},
		restore(memory) {
			for (const id of memory.seen) seen.add(id);
			for (const id of memory.unseen) unseen.add(id);
		},
		destroy() {
			gone = true;
			for (const wait of waits) clearTimeout(wait);
			retryRead.destroy();
			retryMarks.destroy();
		},
	};
}
