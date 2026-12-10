import { describe, expect, it } from 'vitest';
import { copyOnScreen, pingRowVisible } from './pingMe';
import type { PushState } from './push';

const states: PushState[] = ['off', 'denied', 'ios-needs-install', 'on', 'unsupported'];

describe('"Ping me when it\'s my move" shows to a watcher whose device will not get a push', () => {
	it('shows for off, blocked and not-yet-installed while a copy is on screen', () => {
		for (const pushState of ['off', 'denied', 'ios-needs-install'] as const) {
			expect(pingRowVisible({ copyShown: true, pushState }), pushState).toBe(true);
		}
	});

	// Push on needs no offer; where the browser can't do push the Profile has nothing to offer.
	it('is hidden when push is on, and where the browser cannot do push at all', () => {
		expect(pingRowVisible({ copyShown: true, pushState: 'on' })).toBe(false);
		expect(pingRowVisible({ copyShown: true, pushState: 'unsupported' })).toBe(false);
	});

	it('is hidden when no copy is on screen, whatever the push state (the actor, a done-but-changeable player)', () => {
		for (const pushState of states) expect(pingRowVisible({ copyShown: false, pushState }), pushState).toBe(false);
	});

	it('is hidden until the state has been read, rather than flashing', () => {
		expect(pingRowVisible({ copyShown: true, pushState: null })).toBe(false);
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
