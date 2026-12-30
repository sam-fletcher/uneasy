// backoffRetry.ts
// "Ask again, more slowly each time, until one lands" for a single read whose failure mustn't fail the
// load around it (the table's scene, ws/stepReads.ts). A whole load has its own loop, the connection's
// (lib/sync/ws); a view that only wants one more try has lib/sync/retryOnce.
//
// At most one retry waits at a time, so failures can't pile up, and nothing runs once its owner is gone.

export interface BackoffRetry {
	/** A read failed: ask again after the delay, unless a retry is already waiting. */
	failed(): void;
	/** A read landed: a waiting retry is dropped, and the delay starts over. */
	succeeded(): void;
	/** The owner is gone: nothing runs after this, and a late `failed()` schedules nothing. */
	destroy(): void;
}

export function backoffRetry(ask: () => void, firstMs = 1000, maxMs = 30_000): BackoffRetry {
	let timer: ReturnType<typeof setTimeout> | undefined;
	let delay = firstMs;
	let gone = false;
	const drop = () => {
		clearTimeout(timer);
		timer = undefined;
	};
	return {
		failed() {
			if (gone || timer !== undefined) return;
			timer = setTimeout(() => {
				timer = undefined;
				ask();
			}, delay);
			delay = Math.min(delay * 2, maxMs);
		},
		succeeded() {
			drop();
			delay = firstMs;
		},
		destroy() {
			gone = true;
			drop();
		},
	};
}
