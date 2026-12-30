// sheetEscape.ts — which Escape presses close a sheet (RetinueSheet).
//
// A sheet closes on Escape from its window listener. Escape typed in a field
// inside the sheet (the "+ Add a marginalia" box, say) would then close the
// sheet and lose the words typed, so a sheet ignores an Escape that came from
// a text field, or that something else has already handled. Escape anywhere
// else in the sheet (a button, the backdrop, nothing focused) still closes it.
// The field editors that have a Cancel (note, secret, rename) stop the key
// themselves, so they never reach the sheet at all.
//
// Takes the event's fields rather than the event, so it can be tested without
// a DOM: the unit suite runs under Node.

/** The `<input type>` values that take typed text. A checkbox or a button does not. */
const TEXT_INPUT_TYPES = new Set(['text', 'search', 'email', 'url', 'tel', 'password', 'number']);

/** Whether the target is somewhere the user types words: a textarea, a text-like
 *  input, or a contenteditable element. Duck-typed, so no DOM classes are needed. */
export function isTextEntryTarget(target: EventTarget | null): boolean {
	if (!target || typeof target !== 'object') return false;
	const el = target as { tagName?: unknown; type?: unknown; isContentEditable?: unknown };
	if (el.isContentEditable === true) return true;
	const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
	if (tag === 'TEXTAREA') return true;
	if (tag === 'INPUT') {
		const type = typeof el.type === 'string' && el.type !== '' ? el.type.toLowerCase() : 'text';
		return TEXT_INPUT_TYPES.has(type);
	}
	return false;
}

/** Whether a sheet should close on an Escape keydown. Call only for Escape. */
export function sheetClosesOnEscape(e: { defaultPrevented: boolean; target: EventTarget | null }): boolean {
	if (e.defaultPrevented) return false;
	return !isTextEntryTarget(e.target);
}

/** What a sheet does with an Escape keydown: true when it closes on it. Only the top sheet of the
 *  stack answers, and the one that does marks the key handled, so the sheet beneath (which is next
 *  to hear it, after the top one has left the stack) sees `defaultPrevented` and stays. Both halves
 *  are needed, see createSheetStack. Call only for Escape. */
export function sheetAnswersEscape(
	stack: SheetStack,
	id: symbol,
	e: { defaultPrevented: boolean; target: EventTarget | null; preventDefault: () => void },
): boolean {
	if (!stack.isTop(id) || !sheetClosesOnEscape(e)) return false;
	e.preventDefault();
	return true;
}

export type SheetStack = ReturnType<typeof createSheetStack>;

/** The open sheets, oldest first, so an Escape can be answered by the top one only. Help may
 *  open over another sheet (the claim sheet, a retinue), and every sheet listens on the window:
 *  without this one Escape would close both. A sheet takes its place when it opens and gives it
 *  back when it closes; it asks `isTop` before closing on the key.
 *
 *  `isTop` alone is not enough: the browser runs a microtask checkpoint between one listener and
 *  the next, so by the time the lower sheet's listener runs, the top sheet has already closed and
 *  left the stack, and the lower one would see itself on top. The sheet that answers therefore
 *  also marks the key handled (`preventDefault`, which `sheetClosesOnEscape` already respects). */
export function createSheetStack() {
	const open: symbol[] = [];
	return {
		push(id: symbol) {
			if (!open.includes(id)) open.push(id);
		},
		remove(id: symbol) {
			const i = open.indexOf(id);
			if (i !== -1) open.splice(i, 1);
		},
		isTop(id: symbol): boolean {
			return open[open.length - 1] === id;
		},
	};
}

/** The one stack the app's sheets share, and the asset peek joins over them: whatever opened
 *  last answers Escape first. */
export const openSheets = createSheetStack();
