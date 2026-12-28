// When the roll's sheet waits for someone typing on Play, and when it stops waiting.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTypingInPlay } from './typingInPlay.svelte.js';

type Handler = () => void;
const doc = { activeElement: null as unknown, on: new Map<string, Handler>() };
/** What the page's observer is told to run, while it is watching. */
let drawn: Handler | null = null;

beforeEach(() => {
	vi.useFakeTimers();
	doc.activeElement = null;
	doc.on.clear();
	drawn = null;
	vi.stubGlobal(
		'MutationObserver',
		class {
			constructor(private fn: Handler) {}
			observe() {
				drawn = this.fn;
			}
			disconnect() {
				drawn = null;
			}
		},
	);
	vi.stubGlobal('document', {
		get activeElement() {
			return doc.activeElement;
		},
		addEventListener: (type: string, fn: Handler) => doc.on.set(type, fn),
		removeEventListener: (type: string) => doc.on.delete(type),
	});
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

const field = (over: object = {}) => ({ tagName: 'TEXTAREA', isConnected: true, disabled: false, ...over });

/** Play, holding the fields given; a field focused; the listeners on. */
function typingIn(el: object, inPlay: object[] = [el]) {
	const typing = createTypingInPlay(() => ({ contains: (n: object) => inPlay.includes(n) }) as unknown as HTMLElement);
	typing.listen();
	doc.activeElement = el;
	doc.on.get('focusin')!();
	vi.runAllTimers();
	return typing;
}

describe('typing on Play', () => {
	it('counts a focused field in Play, and no other', () => {
		expect(typingIn(field()).typing).toBe(true);
		const elsewhere = field();
		expect(typingIn(elsewhere, []).typing).toBe(false);
		expect(typingIn({ tagName: 'BUTTON', isConnected: true }).typing).toBe(false);
	});

	// A removed field fires no blur in Safari: the page changing is what says to look again.
	it('stops counting a field taken away or locked without a blur, once the page has changed', () => {
		for (const gone of [{ isConnected: false }, { disabled: true }]) {
			const el = field();
			const typing = typingIn(el);
			Object.assign(el, gone);
			expect(typing.now()).toBe(false);
			expect(typing.typing).toBe(true);
			drawn!();
			expect(typing.typing).toBe(false);
		}
	});

	it('keeps counting a field left for a button until the finger lifts, so the tap lands first', () => {
		for (const end of ['pointerup', 'pointercancel']) {
			const typing = typingIn(field());
			doc.on.get('pointerdown')!();
			doc.activeElement = null;
			doc.on.get('focusout')!();
			vi.runAllTimers();
			expect(typing.typing, end).toBe(true);
			expect(typing.now(), end).toBe(true);
			doc.on.get(end)!();
			vi.runAllTimers();
			expect(typing.typing, end).toBe(false);
		}
	});
});
