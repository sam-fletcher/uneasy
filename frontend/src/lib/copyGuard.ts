// copyGuard.ts
// A watcher's copy is the first waiting player's own screen, drawn with their identity, so
// every control on it is the one they would press. It must do nothing for the viewer: this
// is the one place that says so, for every plan at once (decisions: "Screen anatomy" >
// "Several players acting", round 16: "the actor's buttons are drawn, greyed out, and do
// nothing"). Each panel keeps its own click guards; this is the belt over them, and what
// keeps a pick from showing in the viewer's copy when a panel forgot.
//
// What still opens: anything that only reads. A disclosure is a button with `aria-expanded`
// (the card's header, a help row, the buffet's tabs), and anything marked `data-reads`. A
// control is judged by the NEAREST one, so a card's leverage die inside its header button is
// blocked while the header around it still expands. (Its pick box sits beside the button, and
// is blocked as any checkbox is.)
//
// A viewer's own optional move inside a copy sits in a `data-watching='off'` wrapper
// (the host's earned makes): the nearest switch decides, so it stays live.

const CONTROL = 'button, input, select, textarea, [role="checkbox"], [role="button"], [role="radio"], [role="switch"]';
const READS = '[aria-expanded], [data-reads]';

/** True when `target` is a control inside a copy that must not respond. */
export function blockedInCopy(target: EventTarget | null, root: HTMLElement): boolean {
	// Duck-typed rather than `instanceof Element`, so the rule can be unit-tested with no DOM.
	if (!target || typeof (target as Element).closest !== 'function') return false;
	const control = (target as Element).closest(CONTROL);
	if (!control || !root.contains(control)) return false;
	if (control.matches(READS)) return false;
	// The nearest switch decides: a viewer's own move is wrapped in data-watching='off'.
	return control.closest('[data-watching]')?.getAttribute('data-watching') === 'true';
}

const MARK = 'data-copy-inert';
const RO_MARK = 'data-copy-readonly';
const TEXT_TYPES = ['text', 'search', 'number', 'email', 'url', 'tel', 'password'];

/** A control you type into: a textarea, or an input of a text-like type (not a checkbox, radio or button). */
function isTextEntry(el: Element): boolean {
	if (el.matches('textarea')) return true;
	if (!el.matches('input')) return false;
	return TEXT_TYPES.includes((el.getAttribute('type') ?? 'text').toLowerCase());
}

/** Say it too, to assistive tech and to anything that reads `aria-disabled`: every control the guard
 *  blocks is marked, and unmarked when the copy goes. Only what the guard added is removed. A blocked
 *  text box is also made `readonly`, so a tap on a phone does not open the keyboard for typing the
 *  guard would swallow; selecting and copying its text still work. A box that was readonly already
 *  keeps it when the copy goes (we only remove what we added). */
function markInert(root: HTMLElement, on: boolean): void {
	for (const el of Array.from(root.querySelectorAll<HTMLElement>(CONTROL))) {
		const blocked = on && blockedInCopy(el, root);
		if (el.hasAttribute(RO_MARK) && !blocked) {
			el.removeAttribute(RO_MARK);
			el.removeAttribute('readonly');
		}
		if (blocked && isTextEntry(el) && !el.hasAttribute('readonly')) {
			el.setAttribute('readonly', '');
			el.setAttribute(RO_MARK, '');
		}
		if (!on) {
			if (el.hasAttribute(MARK)) {
				el.removeAttribute(MARK);
				el.removeAttribute('aria-disabled');
			}
			continue;
		}
		if (!blocked || el.hasAttribute('aria-disabled')) continue;
		el.setAttribute('aria-disabled', 'true');
		el.setAttribute(MARK, '');
	}
}

/** Svelte action: `use:copyGuard={watching}`. While on, a copy's controls swallow every way
 *  of pressing, typing in or changing them. */
export function copyGuard(node: HTMLElement, on: boolean) {
	let active = on;
	const stop = (e: Event) => {
		if (!active || !blockedInCopy(e.target, node)) return;
		e.preventDefault();
		e.stopPropagation();
	};
	const keys = (e: KeyboardEvent) => {
		// A chord (copy, select all, find) is not a press or a change: let it through, so the viewer
		// can still copy a seeded law out of a copy.
		if (e.ctrlKey || e.metaKey || e.altKey) return;
		const t = e.target;
		const typing = !!t && typeof (t as Element).matches === 'function' && (t as Element).matches('input, textarea');
		if (
			typing
				? e.key.length === 1 || e.key === 'Enter' || e.key === 'Backspace' || e.key === 'Delete'
				: e.key === 'Enter' || e.key === ' '
		)
			stop(e);
	};
	const events = ['click', 'dblclick', 'beforeinput', 'change', 'submit', 'paste', 'cut', 'drop'] as const;
	for (const ev of events) node.addEventListener(ev, stop, true);
	node.addEventListener('keydown', keys, true);
	// A select opens on press, before any click.
	node.addEventListener(
		'mousedown',
		(e) => {
			const t = e.target as Element | null;
			if (active && t && typeof t.closest === 'function' && t.closest('select') && blockedInCopy(t, node))
				e.preventDefault();
		},
		true,
	);
	// Controls come and go as the step changes: mark them as they arrive.
	let queued = false;
	const sweep = () => {
		if (queued || !active || typeof MutationObserver === 'undefined') return;
		queued = true;
		queueMicrotask(() => {
			queued = false;
			markInert(node, active);
		});
	};
	const observer = typeof MutationObserver === 'undefined' ? null : new MutationObserver(sweep);
	observer?.observe(node, { childList: true, subtree: true });
	markInert(node, active);
	return {
		update(next: boolean) {
			active = next;
			markInert(node, active);
		},
		destroy() {
			observer?.disconnect();
			for (const ev of events) node.removeEventListener(ev, stop, true);
			node.removeEventListener('keydown', keys, true);
		},
	};
}
