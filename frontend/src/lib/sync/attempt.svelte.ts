// One request the player can try again: busy while it is out, its failure kept
// as words for ErrorText. A second call while one is out makes no request of its
// own, so a double tap is one request. docs/style/errors.md has the two kinds of
// error.

import { ApiError } from '#lib/api/client.js';

export class Attempt {
	busy = $state(false);
	error = $state('');
	private out: Promise<void> | null = null;

	constructor(
		/** Fetches, and applies what it fetched. */
		private readonly request: () => Promise<void>,
		/** The words for a throw that isn't the API's, a bug's own included; the
		 *  API's messages are already written for players. */
		private readonly fallback: string,
		/** A `load` error stays until a load succeeds, so a retry doesn't blank
		 *  it. An `action` error goes as soon as the player tries again. */
		private readonly kind: 'load' | 'action',
	) {}

	/** Resolves once the request has answered, for a caller with something to do
	 *  next. While one is out, a second call waits on that one. */
	run(): Promise<void> {
		this.out ??= this.send().finally(() => (this.out = null));
		return this.out;
	}

	private async send(): Promise<void> {
		this.busy = true;
		if (this.kind === 'action') this.error = '';
		try {
			await this.request();
			this.error = '';
		} catch (e) {
			this.error = e instanceof ApiError ? e.message : this.fallback;
		} finally {
			this.busy = false;
		}
	}
}
