import { describe, expect, it } from 'vitest';
import { createPressTracker, LONG_PRESS_MS, LONG_PRESS_SLOP } from './longPress';

// A clock the test turns by hand.
function harness() {
	let now = 0;
	let pending: { at: number; fn: () => void; id: number } | null = null;
	let nextId = 1;
	const fired: number[] = [];
	const tracker = createPressTracker({
		onFire: () => fired.push(now),
		setTimer: (fn, ms) => {
			pending = { at: now + ms, fn, id: nextId++ };
			return pending.id;
		},
		clearTimer: (id) => {
			if (pending && pending.id === id) pending = null;
		},
	});
	return {
		tracker,
		fired,
		advance(ms: number) {
			now += ms;
			if (pending && pending.at <= now) {
				const { fn } = pending;
				pending = null;
				fn();
			}
		},
	};
}

describe('the long-press', () => {
	it('fires once after about half a second held still', () => {
		const h = harness();
		h.tracker.down(10, 10);
		h.advance(LONG_PRESS_MS - 1);
		expect(h.fired).toEqual([]);
		h.advance(1);
		expect(h.fired).toEqual([LONG_PRESS_MS]);
	});

	it('does not fire when lifted early: that is a tap', () => {
		const h = harness();
		h.tracker.down(10, 10);
		h.advance(200);
		h.tracker.up();
		h.advance(1000);
		expect(h.fired).toEqual([]);
		expect(h.tracker.consumeTap()).toBe(false);
	});

	it('survives a small wobble, and is cancelled by a move past the slop', () => {
		const h = harness();
		h.tracker.down(100, 100);
		h.tracker.move(100 + LONG_PRESS_SLOP, 100);
		h.advance(LONG_PRESS_MS);
		expect(h.fired.length).toBe(1);

		const g = harness();
		g.tracker.down(100, 100);
		g.tracker.move(100, 100 + LONG_PRESS_SLOP + 1);
		g.advance(LONG_PRESS_MS * 2);
		expect(g.fired).toEqual([]);
	});

	it('is cancelled by the browser taking the touch over (a scroll)', () => {
		const h = harness();
		h.tracker.down(0, 0);
		h.advance(300);
		h.tracker.cancel();
		h.advance(1000);
		expect(h.fired).toEqual([]);
	});

	it('swallows the tap that ends a fired press, once, and not the next tap', () => {
		const h = harness();
		h.tracker.down(0, 0);
		h.advance(LONG_PRESS_MS);
		h.tracker.up();
		expect(h.tracker.consumeTap()).toBe(true);
		expect(h.tracker.consumeTap()).toBe(false);
	});

	it('a press after a fired one whose tap never came starts clean', () => {
		const h = harness();
		h.tracker.down(0, 0);
		h.advance(LONG_PRESS_MS);
		h.tracker.up();
		h.tracker.down(0, 0);
		h.tracker.up();
		expect(h.tracker.consumeTap()).toBe(false);
	});

	// The order a touch really sends: pointerup, then pointerout / pointerleave, then
	// click. Leaving the element must not drop the fired press (the action calls up(),
	// never cancel(), for it), or the closing click would pass as a tap.
	it('keeps a fired press through up() until its tap is consumed', () => {
		const h = harness();
		h.tracker.down(0, 0);
		h.advance(LONG_PRESS_MS);
		expect(h.tracker.fired).toBe(true);
		h.tracker.up(); // pointerup
		h.tracker.up(); // pointerleave
		expect(h.tracker.fired).toBe(true);
		expect(h.tracker.consumeTap()).toBe(true); // the click
		expect(h.tracker.fired).toBe(false);
	});

	it('cancel() (the browser took the touch over) forgets a fired press: no click follows it', () => {
		const h = harness();
		h.tracker.down(0, 0);
		h.advance(LONG_PRESS_MS);
		h.tracker.cancel();
		expect(h.tracker.consumeTap()).toBe(false);
	});
});
