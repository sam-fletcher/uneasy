// When a change of body moves, and what the fading picture of the old one carries.

import { describe, expect, it } from 'vitest';
import { leavingCopy, settles } from './stepSettle';

describe('a change of body', () => {
	it("settles only one body into another, after the viewer's own move", () => {
		expect(settles('pick', 'after', true)).toBe(true);
		expect(settles('pick', 'after', false)).toBe(false);
		expect(settles('pick', 'pick', true)).toBe(false);
		// The dice being out is no body of the step's own.
		expect(settles('', 'pick', true)).toBe(false);
		expect(settles('pick', '', true)).toBe(false);
	});
});

/** As much of an element as `leavingCopy` touches; the unit tests have no DOM. */
class Fake {
	attributes: Record<string, string>;
	classes: Set<string>;
	inert = false;
	value = '';
	checked = false;
	constructor(
		readonly tag: string,
		attributes: Record<string, string> = {},
		readonly children: Fake[] = [],
		classes: string[] = [],
	) {
		this.attributes = { ...attributes };
		this.classes = new Set(classes);
	}
	// Like the real one, carries the attributes and classes but not what was typed or ticked.
	cloneNode(): Fake {
		const children = this.children.map((c) => c.cloneNode());
		return new Fake(this.tag, this.attributes, children, [...this.classes]);
	}
	get all(): Fake[] {
		return this.children.flatMap((c) => [c, ...c.all]);
	}
	querySelectorAll(selector: string): Fake[] {
		const tags = selector.split(', ');
		return this.all.filter((e) => selector === '*' || tags.includes(e.tag));
	}
	removeAttribute(name: string) {
		delete this.attributes[name];
	}
	setAttribute(name: string, value: string) {
		this.attributes[name] = value;
	}
	get classList() {
		return {
			add: (c: string) => this.classes.add(c),
			remove: (c: string) => this.classes.delete(c),
			toggle: (c: string, on: boolean) => (on ? this.classes.add(c) : this.classes.delete(c)),
		};
	}
}

describe('the picture of the leaving body', () => {
	const typed = new Fake('textarea', { id: 'why', name: 'why' });
	typed.value = 'because';
	const ticked = new Fake('input', { name: 'side' });
	ticked.checked = true;
	const body = new Fake(
		'div',
		{ id: 'step', 'data-dimming': '' },
		[new Fake('label', { for: 'why' }), typed, new Fake('div', { 'data-watching': 'false', 'data-own': '' }, [ticked])],
		['step-live', 'step-rising'],
	);
	const picture = leavingCopy(body as unknown as HTMLElement, true) as unknown as Fake;

	it('is out of reach and unread', () => {
		expect(picture.inert).toBe(true);
		expect(picture.attributes['aria-hidden']).toBe('true');
	});

	it('has nothing a selector, a label or a radio group could take for the live one', () => {
		const left = [picture, ...picture.all].flatMap((e) => Object.keys(e.attributes));
		expect(left).toEqual(['aria-hidden']);
	});

	it('shows what had been typed and ticked', () => {
		expect(picture.querySelectorAll('textarea')[0].value).toBe('because');
		expect(picture.querySelectorAll('input')[0].checked).toBe(true);
	});

	it("keeps a copy's grey, and is not mistaken for a body on its way in", () => {
		expect([...picture.classes].sort()).toEqual(['step-ghost', 'step-live', 'was-copy']);
	});
});
