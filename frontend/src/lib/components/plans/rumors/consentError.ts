// consentError.ts — when the line a refused answer left on the consent screen is out of date.
import { ApiError } from '#lib/api/index.js';
import type { TakeConsentRequest } from '#lib/plans/resolutionData/spread_rumors.js';

/**
 * The line speaks of the request the victim tapped on, so a different request clears it: a
 * "lapsed" line must not sit over the Agree of the request that came after. One refusal
 * speaks of the replacement instead ("the request has changed since you saw it", answered
 * 412), so it stays over the next request shown, whether that arrives before or after it.
 */
export class ConsentErrorLine {
	#shown = '';
	#keepNext = false;

	/** The victim answered again: what the last refusal asked to keep is spent. */
	tapped(): void {
		this.#keepNext = false;
	}

	/** The answer was refused. */
	refused(err: unknown): void {
		this.#keepNext = err instanceof ApiError && err.status === 412;
	}

	/** The request on screen is `request`. True when the line is out of date. */
	shows(request: TakeConsentRequest): boolean {
		const key = JSON.stringify(request);
		if (key === this.#shown) return false;
		this.#shown = key;
		const keep = this.#keepNext;
		this.#keepNext = false;
		return !keep;
	}
}
