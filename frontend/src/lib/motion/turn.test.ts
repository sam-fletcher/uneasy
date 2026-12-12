import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTurn, GATHER_MS, TURN_MS, type TurnFrame } from './turn.js';
import type { WatchGate } from './watchGate.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function rig({ watching = true, delay = 0 } = {}) {
	const state = { watching, delay };
	const gate = {
		watching: () => state.watching,
		wordsDelay: () => state.delay,
	} as WatchGate;
	const frames: TurnFrame<string>[] = [];
	const turn = createTurn('old', 'old', {
		gate,
		draw: (frame) => frames.push({ ...frame }),
		after: (ms, fn) => {
			const timer = setTimeout(fn, ms);
			return () => clearTimeout(timer);
		},
	});
	const say = (words: string) => turn.update(words, words);
	const screen = () => frames.at(-1) ?? { current: 'old', leaving: null };
	return { state, say, screen, frames, turn };
}

const run = (ms: number) => vi.advanceTimersByTimeAsync(ms);

describe('a turning line', () => {
	it('draws a change nobody watched at once, with nothing leaving', () => {
		const { say, screen } = rig({ watching: false });
		say('new');
		expect(screen()).toEqual({ current: 'new', leaving: null });
	});

	it('outside a table page draws every change at once', () => {
		const frames: TurnFrame<string>[] = [];
		const turn = createTurn('old', 'old', { gate: null, draw: (f) => frames.push(f), after: () => () => {} });
		turn.update('new', 'new');
		expect(frames).toEqual([{ current: 'new', leaving: null }]);
	});

	it('turns a watched change: the old words leave as the new arrive, then they are gone', async () => {
		const { say, screen } = rig();
		say('new');
		await run(GATHER_MS);
		expect(screen()).toEqual({ current: 'new', leaving: 'old' });
		await run(TURN_MS);
		expect(screen()).toEqual({ current: 'new', leaving: null });
	});

	it('keeps the old words until the clock has had its 300ms', async () => {
		const { state, say, screen } = rig({ delay: 200 });
		say('new');
		await run(GATHER_MS + 199);
		expect(screen()).toEqual({ current: 'old', leaving: null });
		state.delay = 0;
		await run(1);
		expect(screen()).toEqual({ current: 'new', leaving: 'old' });
	});

	it('waits for a clock that a second message moves, and turns once, to the last words', async () => {
		const { state, say, screen, frames } = rig();
		// A row advancing: the row number arrives, then the row state that moves the clock.
		say('Row 2');
		await run(50);
		say('Row 2 · Scene');
		state.delay = 300;
		await run(GATHER_MS);
		expect(screen()).toEqual({ current: 'old', leaving: null });
		state.delay = 0;
		await run(300);
		expect(screen()).toEqual({ current: 'Row 2 · Scene', leaving: 'old' });
		expect(frames.map((f) => f.current)).not.toContain('Row 2');
	});

	it('ends on the last of two changes that land while it waits', async () => {
		const { say, screen, frames } = rig();
		say('second');
		say('third');
		await run(GATHER_MS + TURN_MS);
		expect(screen()).toEqual({ current: 'third', leaving: null });
		expect(frames.map((f) => f.current)).not.toContain('second');
	});

	it('does nothing when the words come back before they turned', async () => {
		const { say, screen } = rig();
		say('new');
		say('old');
		await run(1000);
		expect(screen()).toEqual({ current: 'old', leaving: null });
	});

	it('finishes a turn before starting the next, and ends right', async () => {
		const { say, screen } = rig();
		say('second');
		await run(GATHER_MS + 50);
		say('third');
		expect(screen()).toEqual({ current: 'second', leaving: 'old' });
		await run(TURN_MS - 50 + GATHER_MS);
		expect(screen()).toEqual({ current: 'third', leaving: 'second' });
		await run(TURN_MS);
		expect(screen()).toEqual({ current: 'third', leaving: null });
	});

	it('turns back to nothing further when the words return to those arriving', async () => {
		const { say, screen, frames } = rig();
		say('second');
		await run(GATHER_MS + 50);
		say('third');
		say('second');
		const drawn = frames.length;
		await run(TURN_MS * 3);
		expect(screen()).toEqual({ current: 'second', leaving: null });
		expect(frames.length).toBe(drawn + 1);
	});

	it('draws still a change whose turn had not begun when the tab was hidden', async () => {
		const { state, say, screen } = rig({ delay: 300 });
		say('new');
		await run(GATHER_MS);
		state.watching = false;
		state.delay = 0;
		await run(300);
		expect(screen()).toEqual({ current: 'new', leaving: null });
	});

	it('a reconnect in the middle of a turn leaves only what is true', async () => {
		const { state, say, screen } = rig();
		say('second');
		await run(GATHER_MS + 50);
		state.watching = false;
		say('third');
		await run(1000);
		expect(screen()).toEqual({ current: 'third', leaving: null });
	});
});
