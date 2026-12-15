// retryOnce.ts
// "Ask again once" for a read that failed, as MakeWarPanel does for its war. The budget is one retry
// after the last success, or after the last outside reason to read (a war event, a move of the copy, a
// resync): a read that keeps failing is asked twice in all, never for ever, and a failure that lasts (a
// 403, an outage) costs each open tab one extra request, not one every few seconds. Nothing is scheduled
// once its owner is gone, however late a read's answer arrives.

export interface RetryOnce {
	/** An outside reason to read: the budget is whole again and a retry waiting is dropped. */
	fresh(): void;
	/** A read succeeded. */
	succeeded(): void;
	/** A read failed: ask once more after `ms`, unless that was the retry already (or the owner is gone). */
	failed(): void;
	/** The owner is gone: nothing runs after this, and a late `failed()` schedules nothing. */
	destroy(): void;
}

export function retryOnce(ask: () => void, ms: number): RetryOnce {
	let timer: ReturnType<typeof setTimeout> | undefined;
	let retried = false;
	let gone = false;
	const drop = () => {
		clearTimeout(timer);
		timer = undefined;
	};
	return {
		fresh() {
			retried = false;
			drop();
		},
		succeeded() {
			retried = false;
			drop();
		},
		failed() {
			if (gone || retried) return;
			retried = true;
			drop();
			timer = setTimeout(() => {
				timer = undefined;
				if (!gone) ask();
			}, ms);
		},
		destroy() {
			gone = true;
			drop();
		},
	};
}
