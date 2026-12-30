import { describe, expect, it } from 'vitest';
import { createSheetStack, isTextEntryTarget, sheetAnswersEscape, sheetClosesOnEscape } from './sheetEscape';

/*
 * Which Escape presses close a sheet (RetinueSheet). The window listener hands
 * the event's target and defaultPrevented here. The e2e case in
 * tests/e2e/retinue_pieces.spec.ts drives the real sheet; this pins the
 * decision without a browser.
 */

/** A stand-in for the DOM element fields the decision reads. */
function el(tagName: string, extra: { type?: string; isContentEditable?: boolean } = {}) {
	return { tagName, ...extra } as unknown as EventTarget;
}

describe('sheetClosesOnEscape', () => {
	it('ignores Escape from a textarea (the marginalia field)', () => {
		expect(sheetClosesOnEscape({ defaultPrevented: false, target: el('TEXTAREA') })).toBe(false);
	});

	it('ignores Escape from a text-like input', () => {
		for (const type of ['text', 'search', 'email', 'url', 'tel', 'password', 'number']) {
			expect(sheetClosesOnEscape({ defaultPrevented: false, target: el('INPUT', { type }) }), type).toBe(false);
		}
	});

	it('treats an input with no type as text', () => {
		expect(sheetClosesOnEscape({ defaultPrevented: false, target: el('INPUT', { type: '' }) })).toBe(false);
	});

	it('ignores Escape from a contenteditable element', () => {
		expect(sheetClosesOnEscape({ defaultPrevented: false, target: el('DIV', { isContentEditable: true }) })).toBe(
			false,
		);
	});

	it('closes on Escape from a checkbox (not a text field)', () => {
		expect(sheetClosesOnEscape({ defaultPrevented: false, target: el('INPUT', { type: 'checkbox' }) })).toBe(true);
	});

	it('closes on Escape from a button', () => {
		expect(sheetClosesOnEscape({ defaultPrevented: false, target: el('BUTTON') })).toBe(true);
	});

	it('closes when nothing is focused (target is the body or null)', () => {
		expect(sheetClosesOnEscape({ defaultPrevented: false, target: el('BODY') })).toBe(true);
		expect(sheetClosesOnEscape({ defaultPrevented: false, target: null })).toBe(true);
	});

	it('ignores Escape that something already handled (defaultPrevented)', () => {
		expect(sheetClosesOnEscape({ defaultPrevented: true, target: el('BUTTON') })).toBe(false);
		expect(sheetClosesOnEscape({ defaultPrevented: true, target: el('TEXTAREA') })).toBe(false);
	});
});

describe('isTextEntryTarget', () => {
	it('is false for a select, a link, and a non-object target', () => {
		expect(isTextEntryTarget(el('SELECT'))).toBe(false);
		expect(isTextEntryTarget(el('A'))).toBe(false);
		expect(isTextEntryTarget(null)).toBe(false);
	});

	it('is false for a contenteditable that is switched off', () => {
		expect(isTextEntryTarget(el('DIV', { isContentEditable: false }))).toBe(false);
	});
});

describe('createSheetStack', () => {
	const a = Symbol('a');
	const b = Symbol('b');

	it('lets only the top sheet answer an Escape: Help over a retinue closes alone', () => {
		const stack = createSheetStack();
		stack.push(a); // the retinue
		stack.push(b); // Help, opened over it
		expect(stack.isTop(b)).toBe(true);
		expect(stack.isTop(a)).toBe(false);
	});

	it('hands the key back to the sheet under once the top one is gone', () => {
		const stack = createSheetStack();
		stack.push(a);
		stack.push(b);
		stack.remove(b);
		expect(stack.isTop(a)).toBe(true);
	});

	it('counts a sheet once, however often it opens, and ignores one that is not there', () => {
		const stack = createSheetStack();
		stack.push(a);
		stack.push(b);
		stack.push(a);
		expect(stack.isTop(b)).toBe(true);
		stack.remove(Symbol('never opened'));
		expect(stack.isTop(b)).toBe(true);
	});

	it('has no top when nothing is open', () => {
		expect(createSheetStack().isTop(a)).toBe(false);
	});
});

describe('sheetAnswersEscape: one Escape, one sheet', () => {
	/** A keydown that remembers being handled, as the browser's does. */
	const key = (target: EventTarget | null = el('BUTTON')) => {
		const e = {
			defaultPrevented: false,
			target,
			preventDefault() {
				e.defaultPrevented = true;
			},
		};
		return e;
	};
	const retinue = Symbol('retinue');
	const help = Symbol('help');

	it('the top sheet answers and marks the key handled', () => {
		const stack = createSheetStack();
		stack.push(retinue);
		stack.push(help);
		const e = key();
		expect(sheetAnswersEscape(stack, help, e)).toBe(true);
		expect(e.defaultPrevented).toBe(true);
	});

	it('a sheet that is not on top does not answer, and does not take the key', () => {
		const stack = createSheetStack();
		stack.push(retinue);
		stack.push(help);
		const e = key();
		expect(sheetAnswersEscape(stack, retinue, e)).toBe(false);
		expect(e.defaultPrevented).toBe(false);
	});

	it("Help over a retinue: the browser runs the retinue's listener after Help has left the stack, and the retinue stays", () => {
		const stack = createSheetStack();
		stack.push(retinue);
		stack.push(help);
		const e = key();
		// Help's listener runs first (or second: the order is registration order, which neither sheet controls).
		expect(sheetAnswersEscape(stack, help, e)).toBe(true);
		// Between two listeners the page flushes: Help has closed and left the stack, so the retinue is top.
		stack.remove(help);
		expect(stack.isTop(retinue)).toBe(true);
		// Only the key's handled mark keeps it open.
		expect(sheetAnswersEscape(stack, retinue, e)).toBe(false);
		// The next Escape closes the retinue.
		expect(sheetAnswersEscape(stack, retinue, key())).toBe(true);
	});

	it('the older sheet is heard first: it must see that it is not on top', () => {
		const stack = createSheetStack();
		stack.push(retinue);
		stack.push(help);
		const e = key();
		expect(sheetAnswersEscape(stack, retinue, e)).toBe(false);
		expect(sheetAnswersEscape(stack, help, e)).toBe(true);
	});

	it('still leaves a text field its Escape: the words typed stay', () => {
		const stack = createSheetStack();
		stack.push(help);
		const e = key(el('TEXTAREA'));
		expect(sheetAnswersEscape(stack, help, e)).toBe(false);
		expect(e.defaultPrevented).toBe(false);
	});
});
