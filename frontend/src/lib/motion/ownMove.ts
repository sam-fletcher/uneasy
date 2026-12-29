// ownMove.ts — whether a change on the table page follows the viewer's own move.
//
// What moves right after your own move moves only for the player who tapped (owner, 2026-12-27,
// DECISIONS "Motion", "Right after your own move"). The server's messages don't say who moved, so
// this tab goes by its own requests: a change drawn while one of its moves is out, or just after
// the server took one, is its own. Every move goes through `apiFetch`, so no panel says anything.
//
// What that gets wrong: another player's change that lands in the second or so after your own tap
// moves too. A second tab and a watcher sent nothing, so theirs arrive still.
//
// `useTableMotion().watching()` is asked beside it, as for every other motion: an answer that
// comes back to a hidden tab moves nothing.

import { apiBusy, watchWrites } from '#lib/api/client.js';

/** The window stays open at least this long after the server takes a move: the reads that draw it
 *  are sent after the answer. */
export const OWN_MOVE_MIN_MS = 1000;

/** And for as long as the API is busy, up to this. */
export const OWN_MOVE_MAX_MS = 3000;

/** Each write out holds it open for this long from its own send at most: one that never gets an
 *  answer stops counting. */
export const OWN_MOVE_HANG_MS = 10_000;

/** Writes that change nothing about whose step it is. Every other POST, PUT, PATCH and DELETE is a
 *  move; a test holds every write the client makes to be one or the other. A write on one of
 *  these that does end a step says so where it is sent (`apiFetch`'s third argument). Paths are
 *  apiFetch's own, without "/api"; `[^/]+` stands for an id. */
export const NOT_A_MOVE: RegExp[] = [
	// Accounts, sign-in and the push subscription.
	/^\/accounts(\/.*)?$/,
	/^\/sessions$/,
	/^\/passkeys\/.+$/,
	/^\/push-subscriptions(\/test)?$/,
	/^\/reset-requests$/,
	/^\/password-resets$/,
	// Getting a table.
	/^\/tables$/,
	/^\/tables\/join$/,
	// Words about the app.
	/^\/feedback$/,
	/^\/render-crashes$/,
	// Chat and what has been read.
	/^\/tables\/[^/]+\/posts(\/[^/]+)?$/,
	/^\/tables\/[^/]+\/read-marker(\/rewind)?$/,
	/^\/tables\/[^/]+\/seen\/.+$/,
	/^\/tables\/[^/]+\/activity$/,
	/^\/tables\/[^/]+\/reminder-(mute|restart)$/,
	/^\/tables\/[^/]+\/tone(\/[^/]+)?$/,
	// Edits to what is written on the board. Each route is named, so a new one under an asset is a
	// move until it is listed here.
	/^\/assets\/[^/]+$/,
	/^\/assets\/[^/]+\/(marginalia|secrets)(\/[^/]+)?$/,
	/^\/(laws|rumors|truths)\/[^/]+$/,
];

export function isMove(method: string, path: string, saysMove = false): boolean {
	if (method.toUpperCase() === 'GET') return false;
	if (saysMove) return true;
	const bare = path.split('?')[0];
	return !NOT_A_MOVE.some((pattern) => pattern.test(bare));
}

export interface OwnMoveDeps {
	/** True while any API request is out. */
	busy: () => boolean;
	now: () => number;
}

export interface OwnMove {
	/** A move of this tab's is going out. Call what it returns with whether the server took it. */
	send(): (accepted: boolean) => void;
	/** Whether a change being made now follows this tab's own move. */
	active(): boolean;
	/** Told as each move goes out, before anything it does can be drawn. Returns how to stop. */
	onSend(listener: () => void): () => void;
	/** The page starts reading the table because of a change it is watching (a phase change). The
	 *  window then lasts as long as that read is `holding`, however long it takes. */
	liveRead(holding: () => boolean): void;
	/** Something covers the table (the roll's sheet): nothing behind it moves until the returned
	 *  function is called. */
	cover(): () => void;
}

export function createOwnMove(deps: OwnMoveDeps): OwnMove {
	/** When each write still out was sent. */
	const out = new Set<{ sentAt: number }>();
	let acceptedAt = -Infinity;
	let covers = 0;
	let heldFor: (() => boolean) | null = null;
	const listeners = new Set<() => void>();

	function open(): boolean {
		if ([...out].some((write) => deps.now() - write.sentAt < OWN_MOVE_HANG_MS)) return true;
		const age = deps.now() - acceptedAt;
		if (age < OWN_MOVE_MIN_MS) return true;
		if (age < OWN_MOVE_MAX_MS && deps.busy()) return true;
		return heldFor?.() ?? false;
	}

	return {
		send() {
			const write = { sentAt: deps.now() };
			out.add(write);
			for (const listener of listeners) listener();
			return (accepted) => {
				if (!out.delete(write)) return;
				if (accepted) acceptedAt = deps.now();
			};
		},
		active: () => covers === 0 && open(),
		onSend(listener) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		liveRead(holding) {
			const mine = open();
			heldFor = mine ? holding : null;
		},
		cover() {
			covers++;
			let lifted = false;
			return () => {
				if (lifted) return;
				lifted = true;
				covers--;
			};
		},
	};
}

/** The tab's own. */
export const ownMove: OwnMove = createOwnMove({ busy: apiBusy, now: () => performance.now() });

watchWrites((method, path, saysMove) => (isMove(method, path, saysMove) ? ownMove.send() : null));
