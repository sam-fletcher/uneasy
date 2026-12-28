// tableUse.ts — tells the server this player is using the table, so that a turn
// reminder or a ping for it is skipped (owner, 2026-12-12).
//
// "Used" is opening the table, coming back to it, or a tap, click, key press or
// scroll while its tab is visible. Pointer movement is not use, and neither is
// an open socket: a tab left visible and untouched stops counting an hour after
// its last input. The server remembers it in memory only, so the report rides
// the socket the page already has, at most once every five minutes, and a
// reconnect repeats how old the last use is.
//
// The listeners are all for input a person makes. `scroll` is deliberately not
// among them: the chat feed scrolls itself when a message arrives, which would
// keep an untouched tab in use. A person scrolling raises `wheel`, `touchstart`,
// `keydown` or `pointerdown` (the scrollbar).

/** At most one report of new use this often. */
export const USE_REPORT_GAP_MS = 5 * 60_000;

/** The server takes no use this old or older (hub.UsedMemory), so it isn't
 *  reported. It is also the window a turn reminder is skipped within
 *  (tableUseWindow in handler/push_notifications.go). The server holds a use it
 *  has taken for longer (usedKept in hub/table_use.go). */
export const USE_MEMORY_MS = 60 * 60_000;

/** The server ignores a report that follows the last one it took from this
 *  socket within this (usedMinGap in hub/table_use.go), so none is sent sooner. */
export const SERVER_MIN_GAP_MS = 60_000;

export const USE_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;

/** Sends a frame, and says whether the socket was open to take it. */
export type SendFrame = (msg: object) => boolean;

export type UseDocument = Pick<Document, 'addEventListener' | 'removeEventListener' | 'visibilityState'>;

export interface TableUse {
	/** Call on every socket open, the first and each reconnect, with its sender. */
	connected(send: SendFrame): void;
	/** Removes the listeners. */
	stop(): void;
}

/** Starts watching for use. Call it when the table page mounts: a mount in a
 *  visible tab is itself use. */
export function trackTableUse(doc: UseDocument = document): TableUse {
	let send: SendFrame | null = null;
	// Date.now() and not performance.now(): the latter can stop while a laptop
	// sleeps, and a night's sleep must not read as a minute.
	let lastUse: number | null = null;
	// The newest use the server has been told of, and when.
	let toldUse = -Infinity;
	let sentAt = -Infinity;

	function report(now: number) {
		if (lastUse === null || !send) return;
		const secondsAgo = Math.floor((now - lastUse) / 1000);
		// A frame the socket couldn't take stays unreported: the next open sends it.
		if (!send({ type: 'table.used', payload: { seconds_ago: secondsAgo } })) return;
		toldUse = lastUse;
		sentAt = now;
	}

	function use() {
		if (doc.visibilityState !== 'visible') return;
		const now = Date.now();
		lastUse = now;
		if (now - toldUse >= USE_REPORT_GAP_MS && now - sentAt >= SERVER_MIN_GAP_MS) report(now);
	}

	// Capture, so a component that stops propagation can't hide a tap.
	const listening = { capture: true, passive: true };
	for (const type of USE_EVENTS) doc.addEventListener(type, use, listening);
	doc.addEventListener('visibilitychange', use);
	use();

	return {
		connected(next) {
			send = next;
			const now = Date.now();
			// Never "used now": after a deploy every idle tab reconnects.
			if (lastUse !== null && now - lastUse < USE_MEMORY_MS) report(now);
		},
		stop() {
			for (const type of USE_EVENTS) doc.removeEventListener(type, use, listening);
			doc.removeEventListener('visibilitychange', use);
		},
	};
}
