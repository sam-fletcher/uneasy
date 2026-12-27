import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPushReads, READ_LIMIT_MS } from './pushReads';
import type { PushState } from './push';
import type { PushReading } from './pushDevices';

/** A screen, and a browser whose answers the test gives one at a time. */
function rig() {
	const screen = { state: null as PushState | null };
	const answers: { resolve: (s: PushState) => void; reject: (e: Error) => void }[] = [];
	const reading = (state: PushState): PushReading => ({ state, hash: null, unsaved: false });
	const reads = createPushReads(
		{ current: () => screen.state && reading(screen.state), apply: (r) => (screen.state = r.state) },
		() => new Promise((resolve, reject) => answers.push({ resolve: (state) => resolve(reading(state)), reject })),
	);
	return { screen, answers, reads };
}

const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('createPushReads', () => {
	it('reads "off" once a read has had its limit, and takes the late answer', async () => {
		const { screen, answers, reads } = rig();
		reads.read();
		await vi.advanceTimersByTimeAsync(READ_LIMIT_MS - 1);
		expect(screen.state).toBeNull();
		await vi.advanceTimersByTimeAsync(1);
		expect(screen.state).toBe('off');
		answers[0].resolve('on');
		await settle();
		expect(screen.state).toBe('on');
	});

	it('reads "off" at once for a first read that fails, and keeps what a later one had', async () => {
		const { screen, answers, reads } = rig();
		reads.read();
		answers[0].reject(new Error('no'));
		await settle();
		expect(screen.state).toBe('off');
		reads.read();
		answers[1].resolve('on');
		await settle();
		reads.read();
		answers[2].reject(new Error('no'));
		await settle();
		await vi.advanceTimersByTimeAsync(READ_LIMIT_MS);
		expect(screen.state).toBe('on');
	});

	it('drops a read sent before a change, whether it answers during it or after', async () => {
		const { screen, answers, reads } = rig();
		reads.read();
		reads.read();
		let done = () => {};
		const change = reads.change(async () => {
			await new Promise<void>((resolve) => (done = resolve));
			screen.state = 'on';
		});
		answers[0].resolve('off');
		await settle();
		expect(screen.state).toBeNull();
		done();
		await change;
		answers[1].resolve('off');
		await settle();
		expect(screen.state).toBe('on');
	});

	it('sends no read while a change is out, and reads again once it is over, failed or not', async () => {
		const { answers, reads } = rig();
		const change = reads.change(async () => {
			reads.read();
			throw new Error('no');
		});
		await expect(change).rejects.toThrow('no');
		expect(answers).toHaveLength(0);
		reads.read();
		expect(answers).toHaveLength(1);
	});
});
