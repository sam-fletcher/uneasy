// chipClock.ts — what a chip's clock is doing (table/ChipClock.svelte draws it): absent, at rest,
// sliding in or sliding out, and whether it bounces when it lands.
//
// Pure (timers are passed in) so that a change landing mid-slide is unit-tested.

import type { WatchGate } from './watchGate.js';

/** How long the leaving clock takes to go: the slide, then the chip closing. */
export const LEAVE_MS = 300;

/** 'rest' is drawn with no motion at all; 'in' and 'out' are the two watched changes. */
export type ClockPhase = 'off' | 'rest' | 'in' | 'out';

export interface ClockFrame {
	phase: ClockPhase;
	/** Bounce once landed: a clock arriving on the viewer's own chip. */
	bounce: boolean;
}

export interface ChipClockDeps {
	/** Null outside a table page: everything is drawn still. */
	gate: WatchGate | null;
	/** The viewer's own chip. Read at the change: the viewer's seat can arrive after the chips. */
	isMe: () => boolean;
	draw: (frame: ClockFrame) => void;
	/** Runs `fn` after `ms`; returns how to cancel it. */
	after: (ms: number, fn: () => void) => () => void;
}

export interface ChipClock {
	/** Whether the game is now waiting on this chip's player. */
	set(waiting: boolean): void;
	destroy(): void;
}

export const restingClock = (waiting: boolean): ClockFrame => ({ phase: waiting ? 'rest' : 'off', bounce: false });

export function createChipClock(initiallyWaiting: boolean, deps: ChipClockDeps): ChipClock {
	let frame = restingClock(initiallyWaiting);
	let wanted = initiallyWaiting;
	let cancel: (() => void) | null = null;
	let holding = false;
	let gone = false;

	function draw(phase: ClockPhase, bounce = false) {
		frame = { phase, bounce };
		deps.draw(frame);
	}

	function apply() {
		const here = frame.phase === 'rest' || frame.phase === 'in';
		if (wanted === here) return;
		const watched = deps.gate?.watching() ?? false;
		// A phase change still being read: keep the clock as it is, and take whatever is true
		// once it has landed (often the same, so nothing moves).
		if (watched && deps.gate?.holding()) {
			if (holding) return;
			holding = true;
			void deps.gate.released().then(() => {
				holding = false;
				if (!gone) apply();
			});
			return;
		}
		cancel?.();
		cancel = null;
		if (watched) deps.gate?.clockMoved();
		if (wanted) {
			// A clock turned round before it had left doesn't bounce again.
			draw(watched ? 'in' : 'rest', watched && frame.phase === 'off' && deps.isMe());
		} else if (watched) {
			draw('out');
			cancel = deps.after(LEAVE_MS, () => {
				cancel = null;
				draw('off');
			});
		} else {
			draw('off');
		}
	}

	return {
		set(waiting) {
			wanted = waiting;
			apply();
		},
		destroy() {
			gone = true;
			cancel?.();
		},
	};
}
