// The still-or-watched rule (owner, 2026-12-11, "Motion"): motion only for a change made while
// the player is watching. The load, a reconnect and a tab coming back arrive still; a live
// change moves, a phase change included.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createWatchGate, HOLD_POLL_MS, QUIET_WAIT_MAX_MS, RETURN_GRACE_MS } from './watchGate.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/** A gate over a fake API: `requests` is how many are out, `answer()` finishes them all. */
function rig() {
	const api = {
		requests: 0,
		waiting: [] as Array<() => void>,
		visible: true,
		answer() {
			this.requests = 0;
			for (const done of this.waiting.splice(0)) done();
		},
	};
	const gate = createWatchGate({
		busy: () => api.requests > 0,
		idle: () => new Promise((resolve) => api.waiting.push(resolve)),
		visible: () => api.visible,
		now: () => Date.now(),
		wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
	});
	return { api, gate };
}

const soon = () => vi.advanceTimersByTimeAsync(5);

/** A gate whose first load has landed and settled. */
async function loaded() {
	const r = rig();
	r.gate.load('catch-up')();
	await soon();
	return r;
}

describe('watch gate', () => {
	// A roll's dice falling (the roll's sheet): the clocks would tell the answer first.
	it('holds while anything holds it, and lets the waiting go with the last', async () => {
		const { gate } = await loaded();
		const first = gate.hold();
		const second = gate.hold();
		const let_go = vi.fn();
		void gate.released().then(let_go);
		first();
		first(); // a second call lets go of nothing more
		await soon();
		expect(gate.holding()).toBe(true);
		expect(gate.wordsDelay()).toBe(HOLD_POLL_MS);
		expect(let_go).not.toHaveBeenCalled();
		second();
		await soon();
		expect(gate.holding()).toBe(false);
		expect(let_go).toHaveBeenCalledOnce();
	});

	it('is closed until the first load has landed', async () => {
		const { gate } = rig();
		expect(gate.watching()).toBe(false);
		const landed = gate.load('catch-up');
		await soon();
		expect(gate.watching()).toBe(false);
		landed();
		await soon();
		expect(gate.watching()).toBe(true);
	});

	it("stays closed while the views are still reading what the load didn't", async () => {
		const { api, gate } = rig();
		const landed = gate.load('catch-up');
		api.requests = 1;
		landed();
		await soon();
		expect(gate.watching()).toBe(false);
		api.answer();
		await soon();
		expect(gate.watching()).toBe(true);
	});

	it('stays closed when one read sets off another', async () => {
		const { api, gate } = rig();
		api.requests = 1;
		gate.load('catch-up')();
		await vi.advanceTimersByTimeAsync(0);
		// The first answer is applied and a second read starts in the same turn.
		for (const done of api.waiting.splice(0)) done();
		await soon();
		expect(gate.watching()).toBe(false);
		api.answer();
		await soon();
		expect(gate.watching()).toBe(true);
	});

	it('a reconnect closes it again until its read has settled', async () => {
		const { gate } = await loaded();
		const landed = gate.load('catch-up');
		expect(gate.watching()).toBe(false);
		landed();
		await soon();
		expect(gate.watching()).toBe(true);
	});

	it('a live read (a phase change) leaves it open, so the change moves', async () => {
		const { gate } = await loaded();
		const landed = gate.load('live');
		expect(gate.watching()).toBe(true);
		landed();
		await soon();
		expect(gate.watching()).toBe(true);
	});

	it('holds through a phase change until its reads and the views have landed', async () => {
		const { api, gate } = await loaded();
		expect(gate.holding()).toBe(false);
		const landed = gate.load('live');
		let released = false;
		void gate.released().then(() => (released = true));
		expect(gate.holding()).toBe(true);
		expect(gate.wordsDelay()).toBe(HOLD_POLL_MS);
		// The page's read lands, and a view it opened is still reading.
		api.requests = 1;
		landed();
		await soon();
		expect(gate.holding()).toBe(true);
		expect(released).toBe(false);
		api.answer();
		await soon();
		expect(gate.holding()).toBe(false);
		expect(released).toBe(true);
		expect(gate.watching()).toBe(true);
	});

	it('a newer catch-up is not reopened by an older one landing late', async () => {
		const { gate } = rig();
		const first = gate.load('catch-up');
		const second = gate.load('catch-up');
		first();
		await soon();
		expect(gate.watching()).toBe(false);
		second();
		await soon();
		expect(gate.watching()).toBe(true);
	});

	it('is closed while the tab is hidden, and for a moment after it comes back', async () => {
		const { api, gate } = await loaded();
		api.visible = false;
		gate.hidden();
		expect(gate.watching()).toBe(false);
		api.visible = true;
		gate.shown();
		// What was queued while away arrives now, and is still.
		await vi.advanceTimersByTimeAsync(RETURN_GRACE_MS - 1);
		expect(gate.watching()).toBe(false);
		await soon();
		expect(gate.watching()).toBe(true);
	});

	it('does not move in a hidden tab, even once a read there has settled', async () => {
		const { api, gate } = await loaded();
		api.visible = false;
		gate.hidden();
		gate.load('catch-up')();
		await soon();
		expect(gate.watching()).toBe(false);
	});

	it('gives up waiting on a request that never answers', async () => {
		const { api, gate } = rig();
		api.requests = 1;
		gate.load('catch-up')();
		await vi.advanceTimersByTimeAsync(QUIET_WAIT_MAX_MS - 10);
		expect(gate.watching()).toBe(false);
		await vi.advanceTimersByTimeAsync(20);
		expect(gate.watching()).toBe(true);
	});

	it('makes the words follow the clock by 300ms, and not wait when no clock moved', async () => {
		const { gate } = await loaded();
		expect(gate.wordsDelay()).toBe(0);
		gate.clockMoved();
		expect(gate.wordsDelay()).toBe(300);
		await vi.advanceTimersByTimeAsync(100);
		expect(gate.wordsDelay()).toBe(200);
		await vi.advanceTimersByTimeAsync(500);
		expect(gate.wordsDelay()).toBe(0);
	});
});
