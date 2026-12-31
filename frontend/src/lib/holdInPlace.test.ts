import { afterEach, describe, expect, it, vi } from 'vitest';
import { holdInPlace } from './holdInPlace';

/*
 * How far holdInPlace scrolls, over a stand-in control. That it holds a real one still is
 * tests/e2e/profile_reminders.spec.ts's to show.
 */

/** A screen 667 tall, with a control 44 tall at `top` that moves to `then`. */
function screen(top: number, then: number) {
	let at = top;
	const scrollBy = vi.fn();
	const style = { overflowAnchor: '', removeProperty: () => (style.overflowAnchor = '') };
	vi.stubGlobal('window', { innerHeight: 667, scrollBy });
	vi.stubGlobal('document', {
		documentElement: { style },
		querySelector: () => ({ getBoundingClientRect: () => ({ top: at, bottom: at + 44 }) }),
	});
	return { scrollBy, style, change: () => (at = then) };
}

afterEach(() => vi.unstubAllGlobals());

describe('holdInPlace', () => {
	it('scrolls by however far a control on screen moved', () => {
		const s = screen(300, 413);
		const settle = holdInPlace('#control');
		// The browser's own anchoring is off until the one correction is made.
		expect(s.style.overflowAnchor).toBe('none');
		s.change();
		settle();
		expect(s.scrollBy).toHaveBeenCalledWith({ top: 113, behavior: 'instant' });
		expect(s.style.overflowAnchor).toBe('');
	});

	it.each([
		['above the screen', -44],
		['below it', 667],
	])('leaves a control that is %s alone', (_, top) => {
		const s = screen(top, top + 113);
		const settle = holdInPlace('#control');
		expect(s.style.overflowAnchor).toBe('');
		s.change();
		settle();
		expect(s.scrollBy).not.toHaveBeenCalled();
	});

	it('scrolls nothing for a pressed control that has gone', () => {
		const s = screen(300, 413);
		let isConnected = true;
		const control = {
			getBoundingClientRect: () => ({ top: 300, bottom: 344 }),
			get isConnected() {
				return isConnected;
			},
		};
		const settle = holdInPlace(control as unknown as Element);
		isConnected = false;
		settle();
		expect(s.scrollBy).not.toHaveBeenCalled();
	});
});
