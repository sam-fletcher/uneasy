import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createChipClock, LEAVE_MS, type ClockFrame } from './chipClock.js';
import type { WatchGate } from './watchGate.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function rig({ waiting = false, watching = true, isMe = false } = {}) {
	const state = { watching, holding: false, moved: 0, release: [] as Array<() => void> };
	const gate = {
		watching: () => state.watching,
		holding: () => state.holding,
		released: () => new Promise<void>((resolve) => state.release.push(resolve)),
		clockMoved: () => state.moved++,
	} as unknown as WatchGate;
	const frames: ClockFrame[] = [];
	const clock = createChipClock(waiting, {
		gate,
		isMe: () => isMe,
		draw: (f) => frames.push(f),
		after: (ms, fn) => {
			const timer = setTimeout(fn, ms);
			return () => clearTimeout(timer);
		},
	});
	const finishHold = async () => {
		state.holding = false;
		for (const done of state.release.splice(0)) done();
		await vi.advanceTimersByTimeAsync(0);
	};
	return { clock, state, frames, finishHold, last: () => frames.at(-1) };
}

const run = (ms: number) => vi.advanceTimersByTimeAsync(ms);

describe('a chip clock', () => {
	it('arrives and leaves still when nobody is watching', () => {
		const { clock, state, last } = rig({ watching: false, isMe: true });
		clock.set(true);
		expect(last()).toEqual({ phase: 'rest', bounce: false });
		clock.set(false);
		expect(last()).toEqual({ phase: 'off', bounce: false });
		expect(state.moved).toBe(0);
	});

	it('slides in when watched, and bounces only on your own chip', () => {
		const mine = rig({ isMe: true });
		mine.clock.set(true);
		expect(mine.last()).toEqual({ phase: 'in', bounce: true });
		const theirs = rig();
		theirs.clock.set(true);
		expect(theirs.last()).toEqual({ phase: 'in', bounce: false });
		expect(theirs.state.moved).toBe(1);
	});

	it('slides out, then is gone', async () => {
		const { clock, last } = rig({ waiting: true });
		clock.set(false);
		expect(last()?.phase).toBe('out');
		await run(LEAVE_MS);
		expect(last()?.phase).toBe('off');
	});

	it('turned round before it has left, stays, without bouncing again', async () => {
		const { clock, last } = rig({ waiting: true, isMe: true });
		clock.set(false);
		await run(50);
		clock.set(true);
		await run(LEAVE_MS * 2);
		expect(last()).toEqual({ phase: 'in', bounce: false });
	});

	it('turned away as it arrives, leaves', async () => {
		const { clock, last } = rig();
		clock.set(true);
		clock.set(false);
		await run(LEAVE_MS);
		expect(last()?.phase).toBe('off');
	});

	it('holds through a phase change, and does not move for a gap in a half-read page', async () => {
		const { clock, state, frames, finishHold } = rig({ waiting: true });
		state.holding = true;
		clock.set(false);
		clock.set(true);
		await finishHold();
		expect(frames).toEqual([]);
		expect(state.moved).toBe(0);
	});

	it('takes what is true once the phase change has landed', async () => {
		const { clock, state, frames, finishHold } = rig();
		state.holding = true;
		clock.set(true);
		expect(frames).toEqual([]);
		await finishHold();
		expect(frames.map((f) => f.phase)).toEqual(['in']);
	});
});
