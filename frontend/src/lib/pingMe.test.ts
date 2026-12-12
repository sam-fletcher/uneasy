import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COPY_HOLD_MS, copyOnScreen, copyPresence, pingRowVisible, type CopyPresence } from './pingMe';
import type { PushState } from './push';

const states: PushState[] = ['off', 'denied', 'ios-needs-install', 'on', 'unsupported'];

describe('"Ping me when it\'s my move" shows to a watcher whose device will not get a push', () => {
	const watching = { copy: 'on', yourMove: false } as const;

	it('shows for off, blocked and not-yet-installed while a copy is on screen', () => {
		for (const pushState of ['off', 'denied', 'ios-needs-install'] as const) {
			expect(pingRowVisible({ ...watching, pushState }), pushState).toBe(true);
		}
	});

	// Push on needs no offer; where the browser can't do push the Profile has nothing to offer.
	it('is hidden when push is on, and where the browser cannot do push at all', () => {
		expect(pingRowVisible({ ...watching, pushState: 'on' })).toBe(false);
		expect(pingRowVisible({ ...watching, pushState: 'unsupported' })).toBe(false);
	});

	it('is hidden when no copy is on screen, whatever the push state (the actor, a done-but-changeable player)', () => {
		for (const pushState of states) {
			expect(pingRowVisible({ copy: 'off', yourMove: false, pushState }), pushState).toBe(false);
		}
	});

	it('stays through a hand-off for a watcher, and leaves at once when the move is theirs', () => {
		expect(pingRowVisible({ copy: 'held', yourMove: false, pushState: 'off' })).toBe(true);
		expect(pingRowVisible({ copy: 'held', yourMove: true, pushState: 'off' })).toBe(false);
	});

	// "Your move" only ends the hold: a copy that is drawn has the row, whoever the heading names.
	it('keeps the row over a drawn copy', () => {
		expect(pingRowVisible({ copy: 'on', yourMove: true, pushState: 'off' })).toBe(true);
	});

	it('is hidden until the state has been read, rather than flashing', () => {
		expect(pingRowVisible({ ...watching, pushState: null })).toBe(false);
	});
});

// The tests run with no DOM: a stand-in column that has a copy or not, and a stand-in observer that
// the test fires as the page's own mutations would.
describe('copyPresence follows the copy, holding one that has just left', () => {
	let drawn = false;
	let mutate: () => void = () => {};
	let disconnected = false;
	const column = { querySelector: () => (drawn ? {} : null) } as unknown as HTMLElement;
	const reported: CopyPresence[] = [];

	function watch(initially: boolean) {
		drawn = initially;
		return copyPresence(column, (copy) => reported.push(copy));
	}
	function draw(now: boolean) {
		drawn = now;
		mutate();
	}

	beforeEach(() => {
		vi.useFakeTimers();
		reported.length = 0;
		disconnected = false;
		vi.stubGlobal(
			'MutationObserver',
			class {
				constructor(callback: () => void) {
					mutate = callback;
				}
				observe() {}
				disconnect() {
					disconnected = true;
				}
			},
		);
	});
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	it('reports a copy at once, on arrival and on a later mutation', () => {
		watch(true);
		expect(reported).toEqual(['on']);
		reported.length = 0;
		draw(false);
		vi.advanceTimersByTime(COPY_HOLD_MS);
		draw(true);
		expect(reported).toEqual(['held', 'off', 'on']);
	});

	it('never reports "off" when the next copy arrives within the hold', () => {
		watch(true);
		draw(false);
		vi.advanceTimersByTime(COPY_HOLD_MS - 1);
		draw(true);
		vi.advanceTimersByTime(COPY_HOLD_MS * 2);
		expect(reported).toEqual(['on', 'held', 'on']);
	});

	// Other mutations during the gap (the heading's words) must not start the wait again.
	it('reports "off" once the hold runs out, counted from when the copy left', () => {
		watch(true);
		draw(false);
		vi.advanceTimersByTime(COPY_HOLD_MS - 1);
		draw(false);
		expect(reported).toEqual(['on', 'held']);
		vi.advanceTimersByTime(1);
		expect(reported).toEqual(['on', 'held', 'off']);
	});

	it('has nothing to hold where there was no copy', () => {
		watch(false);
		draw(false);
		vi.advanceTimersByTime(COPY_HOLD_MS);
		expect(reported).toEqual([]);
	});

	it('stops watching and drops its wait when the column goes', () => {
		const action = watch(true);
		draw(false);
		action.destroy();
		vi.advanceTimersByTime(COPY_HOLD_MS);
		expect(disconnected).toBe(true);
		expect(reported).toEqual(['on', 'held']);
	});
});

describe('a copy is on screen when something is faded by the switch', () => {
	// The selector is the whole contract: `true` is a copy; `false` (a live step) and `off` (the viewer's
	// own move inside a copy) are not. A stub says which selector was asked.
	const root = (present: Set<string>): ParentNode =>
		({ querySelector: (sel: string) => (present.has(sel) ? {} : null) }) as unknown as ParentNode;

	it('asks for data-watching="true" only', () => {
		let asked = '';
		copyOnScreen({
			querySelector: (sel: string) => {
				asked = sel;
				return null;
			},
		} as unknown as ParentNode);
		expect(asked).toBe('[data-watching="true"]');
	});

	it('is true with a copy under the root and false without', () => {
		expect(copyOnScreen(root(new Set(['[data-watching="true"]'])))).toBe(true);
		expect(copyOnScreen(root(new Set()))).toBe(false);
	});
});
