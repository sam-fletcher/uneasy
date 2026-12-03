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
