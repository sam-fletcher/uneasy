import { describe, expect, it } from 'vitest';
import { isTextEntryTarget, sheetClosesOnEscape } from './sheetEscape';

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
