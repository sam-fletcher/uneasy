import { describe, expect, it } from 'vitest';
import { blockedInCopy, copyGuard } from './copyGuard';

// A tiny stand-in for the DOM (the unit suite has none): an element knows its parent, its
// attributes and whether it is a control, which is all the rule reads. The real thing is
// checked in the browser (frontend/tests/e2e, and the side-by-side shots).
type Fake = {
	tag: string;
	attrs: Record<string, string>;
	parent: Fake | null;
	closest(sel: string): Fake | null;
	matches(sel: string): boolean;
	contains(o: Fake): boolean;
	getAttribute(n: string): string | null;
	hasAttribute(n: string): boolean;
	setAttribute(n: string, v: string): void;
	removeAttribute(n: string): void;
};
function el(tag: string, attrs: Record<string, string> = {}, parent: Fake | null = null): Fake {
	const e: Fake = {
		tag,
		attrs,
		parent,
		matches(sel) {
			return sel
				.split(',')
				.map((s) => s.trim())
				.some((s) => {
					const m = s.match(/^\[([a-z-]+)(?:="([^"]*)")?\]$/);
					if (m) return m[1]! in attrs && (m[2] === undefined || attrs[m[1]!] === m[2]);
					return s === tag;
				});
		},
		closest(sel) {
			let c: Fake | null = e;
			while (c) {
				if (c.matches(sel)) return c;
				c = c.parent;
			}
			return null;
		},
		contains(o) {
			let c: Fake | null = o;
			while (c) {
				if (c === e) return true;
				c = c.parent;
			}
			return false;
		},
		getAttribute(n) {
			return n in attrs ? attrs[n]! : null;
		},
		hasAttribute(n) {
			return n in attrs;
		},
		setAttribute(n, v) {
			attrs[n] = v;
		},
		removeAttribute(n) {
			delete attrs[n];
		},
	};
	return e;
}
const as = (f: Fake) => f as unknown as EventTarget;
const root = (f: Fake) => f as unknown as HTMLElement;

describe('what a copy leaves still', () => {
	const copy = el('div', { 'data-watching': 'true' });

	it('blocks a button, a pick box and a text box', () => {
		expect(blockedInCopy(as(el('button', {}, copy)), root(copy))).toBe(true);
		expect(
			blockedInCopy(as(el('span', { role: 'checkbox' }, el('button', { 'aria-expanded': 'false' }, copy))), root(copy)),
		).toBe(true);
		expect(blockedInCopy(as(el('textarea', {}, copy)), root(copy))).toBe(true);
	});

	it("blocks a card's die toggle beside its header, and lets the header open", () => {
		const row = el('div', {}, copy);
		expect(blockedInCopy(as(el('button', { 'aria-pressed': 'false' }, row)), root(copy))).toBe(true);
		expect(blockedInCopy(as(el('button', { 'aria-expanded': 'false' }, row)), root(copy))).toBe(false);
	});

	it('lets a disclosure open, and anything marked as only reading', () => {
		expect(blockedInCopy(as(el('button', { 'aria-expanded': 'false' }, copy)), root(copy))).toBe(false);
		expect(blockedInCopy(as(el('button', { 'data-reads': '' }, copy)), root(copy))).toBe(false);
	});

	it("leaves a viewer's own move inside a copy live: the nearest switch decides", () => {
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
			addEventListener: (ev: string, h: Handler) => {
				(handlers[ev] ??= []).push(h);
			},
			removeEventListener: () => {},
			querySelectorAll: () => [],
		});
		const action = copyGuard(node as unknown as HTMLElement, on);
		const fire = (ev: string, target: Fake, extra: Record<string, unknown> = {}) => {
			const e = {
				target,
				defaultPrevented: false,
				stopped: false,
				preventDefault() {
					this.defaultPrevented = true;
				},
				stopPropagation() {
					this.stopped = true;
				},
				key: '',
				...extra,
			};
			for (const h of handlers[ev] ?? []) h(e);
			return e;
		};
		return { copy, fire, action };
	}

	it.each(['click', 'beforeinput', 'change', 'submit', 'paste', 'cut', 'drop'])(
		'swallows %s on a button, a pick box and a text box',
		(ev) => {
			const { copy, fire } = mount();
			for (const target of [el('button', {}, copy), el('span', { role: 'checkbox' }, copy), el('textarea', {}, copy)]) {
				const e = fire(ev, target);
				expect(e.defaultPrevented, `${ev} on ${target.tag}`).toBe(true);
				expect(e.stopped).toBe(true);
			}
		},
	);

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

// A text box in a copy is readonly, so a tap does not raise a phone's keyboard for typing the guard
// swallows. The guard marks what it added, so it takes back only that.
describe("a copy's text boxes are readonly", () => {
	function mountWith(make: (copy: Fake) => Fake[], on = true) {
		const copy = el('div', { 'data-watching': 'true' });
		const kids = make(copy);
		const node = Object.assign(copy, {
			addEventListener: () => {},
			removeEventListener: () => {},
			querySelectorAll: () => kids,
		});
		const action = copyGuard(node as unknown as HTMLElement, on);
		return { copy, kids, action };
	}

	it('marks a textarea and a text-like input readonly', () => {
		const { kids } = mountWith((c) => [
			el('textarea', {}, c),
			el('input', {}, c),
			el('input', { type: 'text' }, c),
			el('input', { type: 'search' }, c),
			el('input', { type: 'number' }, c),
			el('input', { type: 'email' }, c),
			el('input', { type: 'url' }, c),
			el('input', { type: 'tel' }, c),
			el('input', { type: 'password' }, c),
		]);
		for (const k of kids) expect('readonly' in k.attrs, `${k.tag} ${k.attrs.type ?? ''}`).toBe(true);
	});

	it('takes readonly back when the copy goes, only where the guard added it', () => {
		const { kids, action } = mountWith((c) => [el('textarea', {}, c), el('textarea', { readonly: '' }, c)]);
		const [mine, theirs] = kids as [Fake, Fake];
		expect('readonly' in mine.attrs).toBe(true);
		action.update(false);
		expect('readonly' in mine.attrs).toBe(false);
		expect('data-copy-readonly' in mine.attrs).toBe(false);
		expect('readonly' in theirs.attrs).toBe(true); // readonly for its own reasons: kept, then and now
	});

	it("leaves a viewer's own field (data-watching=off) editable", () => {
		const { kids } = mountWith((c) => {
			const own = el('div', { 'data-watching': 'off' }, c);
			return [el('textarea', {}, own)];
		});
		expect('readonly' in kids[0]!.attrs).toBe(false);
	});

	it('does not give a checkbox, radio, button or select readonly', () => {
		const { kids } = mountWith((c) => [
			el('input', { type: 'checkbox' }, c),
			el('input', { type: 'radio' }, c),
			el('input', { type: 'button' }, c),
			el('button', {}, c),
			el('select', {}, c),
		]);
		for (const k of kids) expect('readonly' in k.attrs, `${k.tag} ${k.attrs.type ?? ''}`).toBe(false);
	});

	it('does not touch a text box before the copy is on', () => {
		const { kids, action } = mountWith((c) => [el('textarea', {}, c)], false);
		expect('readonly' in kids[0]!.attrs).toBe(false);
		action.update(true);
		expect('readonly' in kids[0]!.attrs).toBe(true);
	});
});
