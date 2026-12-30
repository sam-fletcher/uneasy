// newestRead.ts — a panel's own read, asked again whenever something says its answer moved. Several can be out
// at once, and only the newest-sent answer is kept, whatever order they land in. An answer can also arrive
// without being asked for (`carried`), and takes its place in the same order.
//
// A failure does not count as an answer: it leaves an older read, still out, free to land, which would
// otherwise be thrown away for an error and the state from before both (`inSendOrder` in lib/sync/handOff keeps the
// same rule for a read marked `failed`, as MakeWarPanel marks its own).
//
// A failed read is asked once more (lib/sync/retryOnce); an older answer landing meanwhile leaves that retry
// waiting. If the retry fails too, nothing asks again until the next `refresh`, so an older answer that lands
// after it stays on screen, behind, until then.

import { retryOnce } from './retryOnce.js';

export interface NewestRead<T> {
	/** An answer that came without being asked for (a move's message): newer than every read still out. */
	carried(answer: T): void;
	/** An outside reason to read: an event, a new plan, a move of the viewer's own. */
	refresh(): Promise<void>;
	/** The owner is gone: no retry runs after this. */
	destroy(): void;
}

export function newestRead<T>(deps: {
	ask: () => Promise<T>;
	land: (answer: T) => void;
	fail: (error: unknown) => void;
	retryMs: number;
}): NewestRead<T> {
	let sent = 0;
	/** The number of the answer on screen, and of the newest read that failed. */
	let landed = 0;
	let lost = 0;
	const retry = retryOnce(() => void read(), deps.retryMs);

	async function read() {
		const mine = ++sent;
		let answer: T;
		try {
			answer = await deps.ask();
		} catch (e) {
			if (mine < landed) return;
			lost = Math.max(lost, mine);
			deps.fail(e);
			retry.failed();
			return;
		}
		if (mine < landed) return;
		landed = mine;
		deps.land(answer);
		if (mine > lost) retry.succeeded();
	}

	return {
		carried(answer) {
			landed = ++sent;
			deps.land(answer);
		},
		refresh() {
			retry.fresh();
			return read();
		},
		destroy: () => retry.destroy(),
	};
}
