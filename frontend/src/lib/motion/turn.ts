// turn.ts — when a line of words turns over, and what is on each layer while it does
// (shared/LedgerTurn.svelte draws it).
//
// A change the player is watching waits until WORDS_FOLLOW_MS after a clock moved (only for
// GATHER_MS if none did), then turns: the old words leave as the new ones arrive. A change nobody watched is
// simply there. Newer words that land while one is waiting replace it; while one is turning they
// wait for it to finish, so two changes at once always end on the last one.
//
// Pure (timers are passed in) so the order of things is unit-tested.

import type { WatchGate } from './watchGate.js';

/** One change at the table reaches the page as more than one message: a row advancing is a
 *  `row.advanced` and then the `row_state.changed` that moves the clock, some 50ms apart. A line
 *  waits this long for the rest before it turns, so it turns once, after the clock. Short enough
 *  to read as "at once" when no clock moves. */
export const GATHER_MS = 100;

/** The longest either layer animates: the new words start 100 ms in and take 220 ms. */
export const TURN_MS = 320;

export interface TurnFrame<T> {
	/** The words on screen, or arriving. */
	current: T;
	/** The words leaving, while a turn is under way. */
	leaving: T | null;
}

export interface TurnDeps<T> {
	/** Null outside a table page: everything is drawn still. */
	gate: WatchGate | null;
	draw: (frame: TurnFrame<T>) => void;
	/** Runs `fn` after `ms`; returns how to cancel it. */
	after: (ms: number, fn: () => void) => () => void;
}

export interface Turn<T> {
	/** The latest value, and the words it reads as. Same words: redrawn in place. */
	update(value: T, words: string): void;
	destroy(): void;
}

export function createTurn<T>(initial: T, initialWords: string, deps: TurnDeps<T>): Turn<T> {
	let shown = { value: initial, words: initialWords };
	let next: { value: T; words: string } | null = null;
	let leaving: T | null = null;
	// The timer running: the wait before a turn, or the turn itself.
	let cancel: (() => void) | null = null;
	const turning = () => leaving !== null;

	const draw = () => deps.draw({ current: shown.value, leaving });

	function settle(value: T, words: string) {
		cancel?.();
		cancel = null;
		next = null;
		leaving = null;
		shown = { value, words };
		draw();
	}

	function start() {
		cancel = null;
		if (!next) return;
		// The tab was hidden, or the socket came back, while this line was waiting.
		if (!deps.gate?.watching()) {
			settle(next.value, next.words);
			return;
		}
		// A clock may have moved while this line was waiting.
		const delay = deps.gate?.wordsDelay() ?? 0;
		if (delay > 0) {
			cancel = deps.after(delay, start);
			return;
		}
		leaving = shown.value;
		shown = next;
		next = null;
		draw();
		cancel = deps.after(TURN_MS, () => {
			cancel = null;
			leaving = null;
			draw();
			if (next) schedule();
		});
	}

	function schedule() {
		cancel = deps.after(GATHER_MS, start);
	}

	return {
		update(value, words) {
			// The words on screen (or arriving), even after others were waiting to replace them:
			// drawn in place, and nothing left to turn to.
			if (words === shown.words) {
				shown.value = value;
				next = null;
				if (!turning()) {
					cancel?.();
					cancel = null;
				}
				draw();
				return;
			}
			if (next && words === next.words) {
				next.value = value;
				return;
			}
			if (!deps.gate?.watching()) {
				settle(value, words);
				return;
			}
			const waiting = next !== null;
			next = { value, words };
			if (!waiting && !turning()) schedule();
		},
		destroy() {
			cancel?.();
			cancel = null;
		},
	};
}
