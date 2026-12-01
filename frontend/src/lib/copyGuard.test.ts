import { describe, expect, it } from 'vitest';
import { blockedInCopy, copyGuard } from './copyGuard';

// A tiny stand-in for the DOM (the unit suite has none): an element knows its parent, its
// attributes and whether it is a control, which is all the rule reads. The real thing is
// checked in the browser (frontend/tests/e2e, and the side-by-side shots).
type Fake = {
	tag: string; attrs: Record<string, string>; parent: Fake | null;
	closest(sel: string): Fake | null; matches(sel: string): boolean; contains(o: Fake): boolean;
	getAttribute(n: string): string | null;
};
function el(tag: string, attrs: Record<string, string> = {}, parent: Fake | null = null): Fake {
	const e: Fake = {
		tag, attrs, parent,
		matches(sel) {
			return sel.split(',').map(s => s.trim()).some(s => {
				const m = s.match(/^\[([a-z-]+)(?:="([^"]*)")?\]$/);
				if (m) return m[1]! in attrs && (m[2] === undefined || attrs[m[1]!] === m[2]);
				return s === tag;
			});
		},
		closest(sel) { let c: Fake | null = e; while (c) { if (c.matches(sel)) return c; c = c.parent; } return null; },
		contains(o) { let c: Fake | null = o; while (c) { if (c === e) return true; c = c.parent; } return false; },
		getAttribute(n) { return n in attrs ? attrs[n]! : null; },
	};
	return e;
}
const as = (f: Fake) => f as unknown as EventTarget;
const root = (f: Fake) => f as unknown as HTMLElement;

describe('what a copy leaves still', () => {
	const copy = el('div', { 'data-watching': 'true' });

	it('blocks a button, a pick box and a text box', () => {
		expect(blockedInCopy(as(el('button', {}, copy)), root(copy))).toBe(true);
		expect(blockedInCopy(as(el('span', { role: 'checkbox' }, el('button', { 'aria-expanded': 'false' }, copy))), root(copy))).toBe(true);
		expect(blockedInCopy(as(el('textarea', {}, copy)), root(copy))).toBe(true);
	});

	it('lets a disclosure open, and anything marked as only reading', () => {
		expect(blockedInCopy(as(el('button', { 'aria-expanded': 'false' }, copy)), root(copy))).toBe(false);
		expect(blockedInCopy(as(el('button', { 'data-reads': '' }, copy)), root(copy))).toBe(false);
	});

	it('leaves a viewer\'s own move inside a copy live: the nearest switch decides', () => {
		const own = el('div', { 'data-watching': 'off' }, copy);
		expect(blockedInCopy(as(el('button', {}, own)), root(copy))).toBe(false);
	});

	it('does nothing outside a copy, or for what is not a control', () => {
		const live = el('div', { 'data-watching': 'false' });
		expect(blockedInCopy(as(el('button', {}, live)), root(live))).toBe(false);
		expect(blockedInCopy(as(el('p', {}, copy)), root(copy))).toBe(false);
		expect(blockedInCopy(null, root(copy))).toBe(false);
	});
});

// The listeners: the rule above decides, these must act on it for every way a control is used.
describe('what the guard does with each event', () => {
	type Handler = (e: Record<string, unknown>) => void;
	function mount(on = true) {
		const copy = el('div', { 'data-watching': 'true' });
		const handlers: Record<string, Handler[]> = {};
		const node = Object.assign(copy, {
			addEventListener: (ev: string, h: Handler) => { (handlers[ev] ??= []).push(h); },
			removeEventListener: () => {},
			querySelectorAll: () => [],
		});
		const action = copyGuard(node as unknown as HTMLElement, on);
		const fire = (ev: string, target: Fake, extra: Record<string, unknown> = {}) => {
			const e = { target, defaultPrevented: false, stopped: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; }, key: '', ...extra };
			for (const h of handlers[ev] ?? []) h(e);
			return e;
		};
		return { copy, fire, action };
	}

	it.each(['click', 'beforeinput', 'change', 'submit', 'paste', 'cut', 'drop'])('swallows %s on a button, a pick box and a text box', (ev) => {
		const { copy, fire } = mount();
		for (const target of [el('button', {}, copy), el('span', { role: 'checkbox' }, copy), el('textarea', {}, copy)]) {
			const e = fire(ev, target);
			expect(e.defaultPrevented, `${ev} on ${target.tag}`).toBe(true);
			expect(e.stopped).toBe(true);
		}
	});

	it('swallows Enter and Space on a button, and any typed character in a text box', () => {
		const { copy, fire } = mount();
		expect(fire('keydown', el('button', {}, copy), { key: 'Enter' }).defaultPrevented).toBe(true);
		expect(fire('keydown', el('button', {}, copy), { key: ' ' }).defaultPrevented).toBe(true);
		expect(fire('keydown', el('textarea', {}, copy), { key: 'a' }).defaultPrevented).toBe(true);
	});

	it('lets a chord through, so a seeded text can still be copied out of a copy', () => {
		const { copy, fire } = mount();
		for (const mod of ['ctrlKey', 'metaKey', 'altKey']) {
			expect(fire('keydown', el('textarea', {}, copy), { key: 'c', [mod]: true }).defaultPrevented, mod).toBe(false);
		}
	});

	it('lets a disclosure and a read-only control through', () => {
		const { copy, fire } = mount();
		expect(fire('click', el('button', { 'aria-expanded': 'false' }, copy)).defaultPrevented).toBe(false);
		expect(fire('click', el('button', { 'data-reads': '' }, copy)).defaultPrevented).toBe(false);
	});

	it('does nothing once the copy is gone', () => {
		const { copy, fire, action } = mount(true);
		action.update(false);
		expect(fire('click', el('button', {}, copy)).defaultPrevented).toBe(false);
	});
});
