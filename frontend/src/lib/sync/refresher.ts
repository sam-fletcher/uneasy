// A view's read of its own state, as the Shake-Up screen makes it: only the newest answer lands
// (lib/sync/latestOnly), a failed read assigns nothing and is asked once more a moment later (lib/sync/retryOnce),
// and every outside reason to read (an event, a resync, the player's own move) makes that budget whole again.
// Plain TypeScript so the order of those is unit-tested; the screen holds one and destroys it with itself.

import { latestOnly } from './latestOnly';
import { retryOnce } from './retryOnce';

export interface Refresher {
	/** An outside reason to read: the retry budget is whole again, and the read goes out. Never throws. */
	refresh(): Promise<void>;
	/** The owner is gone: nothing is asked after this. */
	destroy(): void;
}

export function refresher<T>(
	load: () => Promise<T>,
	onResult: (value: T) => void,
	onError: (error: unknown) => void,
	retryAfterMs = 3000,
): Refresher {
	// `read` is used by `retry` before it is assigned only when a timer fires, which is after both exist.
	const retry = retryOnce(() => void read(), retryAfterMs);
	const read = latestOnly(
		load,
		(value) => {
			onResult(value);
			retry.succeeded();
		},
		(error) => {
			onError(error);
			retry.failed();
		},
	);
	return {
		refresh() {
			retry.fresh();
			return read();
		},
		destroy: () => retry.destroy(),
	};
}
