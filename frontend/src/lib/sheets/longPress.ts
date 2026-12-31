// longPress.ts — a press held still for about half a second, as a Svelte action.
// On a phone it opens a message's sheet (owner, 2026-12-05, "Editing a chat
// message"); a mouse has the "⋯" button instead, so only touch and pen count here.
//
// The pure core, `createPressTracker`, takes its timer as a parameter so the rules
// can be tested without a browser:
//   - a press fires after `ms` (500) if it is still down and has not moved more
//     than `slop` (10px) from where it began;
//   - moving further, lifting, or the browser taking the touch over (a scroll)
//     cancels it;
//   - after it fires, the tap that ends the press must NOT count as a tap, or the
//     message's time would toggle as the sheet opens (`consumeTap`).

export const LONG_PRESS_MS = 500;
export const LONG_PRESS_SLOP = 10;

export interface PressTrackerOptions {
	ms?: number;
	slop?: number;
	onFire: () => void;
	/** Test seam: defaults to setTimeout / clearTimeout. */
	setTimer?: (fn: () => void, ms: number) => unknown;
	clearTimer?: (id: unknown) => void;
}

export interface PressTracker {
	down(x: number, y: number): void;
	move(x: number, y: number): void;
	/** The finger lifted: the press is over (a fired one leaves its tap to swallow). */
	up(): void;
	/** The browser took the touch over (a scroll began), or the press was abandoned. */
	cancel(): void;
	/** Whether the tap that follows a fired press should be swallowed; clears itself. */
	consumeTap(): boolean;
	/** Whether a press has fired and its closing tap has not been dealt with yet. */
	readonly fired: boolean;
	readonly pressing: boolean;
}

export function createPressTracker(opts: PressTrackerOptions): PressTracker {
	const ms = opts.ms ?? LONG_PRESS_MS;
	const slop = opts.slop ?? LONG_PRESS_SLOP;
	const setT = opts.setTimer ?? ((fn, t) => setTimeout(fn, t));
	const clearT = opts.clearTimer ?? ((id) => clearTimeout(id as ReturnType<typeof setTimeout>));
	let timer: unknown = null;
	let startX = 0;
	let startY = 0;
	let pressing = false;
	let fired = false;

	function stop() {
		if (timer != null) clearT(timer);
		timer = null;
		pressing = false;
	}

	return {
		down(x, y) {
			stop();
			fired = false;
			startX = x;
			startY = y;
			pressing = true;
			timer = setT(() => {
				timer = null;
				fired = true;
				opts.onFire();
			}, ms);
		},
		move(x, y) {
			if (!pressing || timer == null) return;
			if (Math.hypot(x - startX, y - startY) > slop) stop();
		},
		up() {
			stop();
		},
		cancel() {
			stop();
			fired = false;
		},
		consumeTap() {
			const was = fired;
			fired = false;
			return was;
		},
		get pressing() {
			return pressing;
		},
		get fired() {
			return fired;
		},
	};
}

export interface LongPressOptions {
	onLongPress: () => void;
	/** False while the message is being edited: a press there is the text field's. */
	enabled?: boolean;
}

/** Controls a press should leave alone: a button inside the message (the "⋯"), a
 *  field, a link. */
const OWN_TOUCH = 'button, a, input, textarea, select, [contenteditable="true"]';

/**
 * `{@attach fromAction(longPress, () => ({ onLongPress }))}` on a message. While a touch is held the node
 * wears `data-pressing` (the stylesheet turns text selection off for exactly that
 * long, so a drag-to-scroll or a tap still behaves normally), and a long-press
 * stops the browser's own callout menu and swallows the tap that ends it.
 */
export function longPress(node: HTMLElement, options: LongPressOptions) {
	let opts = options;
	let lastPointerType = 'mouse';
	const tracker = createPressTracker({ onFire: () => opts.onLongPress() });

	// The tap that ends a fired press follows its pointerup at once. If none comes (a
	// context menu took it), the flag must not wait for the next real tap and eat it:
	// it is dropped a moment later, and by any new pointerdown, even one this action
	// ignores (a press on the message's own button, or on its edit field).
	let staleTimer: ReturnType<typeof setTimeout> | null = null;
	function forgetTap() {
		if (staleTimer) clearTimeout(staleTimer);
		staleTimer = null;
		tracker.cancel();
	}

	function end() {
		tracker.up();
		delete node.dataset.pressing;
		if (staleTimer) clearTimeout(staleTimer);
		staleTimer = setTimeout(forgetTap, 400);
	}

	function onDown(e: PointerEvent) {
		forgetTap();
		lastPointerType = e.pointerType;
		if (e.pointerType === 'mouse' || !e.isPrimary || opts.enabled === false) return;
		if ((e.target as Element | null)?.closest(OWN_TOUCH)) return;
		node.dataset.pressing = '';
		tracker.down(e.clientX, e.clientY);
	}
	function onMove(e: PointerEvent) {
		if (e.pointerType !== 'mouse') tracker.move(e.clientX, e.clientY);
	}
	// The browser took the touch over (a scroll began): no tap will follow.
	function onCancel() {
		tracker.cancel();
		delete node.dataset.pressing;
	}
	// On touch the browser sends pointerup, then pointerout and pointerleave, and only
	// then the click. Leaving must therefore NOT forget a fired press, or the click
	// that ends it would count as a tap (and toggle the time as the sheet opens). A
	// touch pointer is captured by the message, so leaving is no reason to stop a
	// press either; it only tidies up.
	function onLeave() {
		tracker.up();
		delete node.dataset.pressing;
	}
	// The finger lifting after a fired press: the sheet is already open under it, so
	// the click the browser would make must not reach what is there (its scrim, a row).
	// Cancelling touchend drops that click altogether; the click handler below stays
	// as the second line for engines that send it anyway.
	function onTouchEnd(e: TouchEvent) {
		if (tracker.fired && e.cancelable) e.preventDefault();
	}
	// In the capture phase, so it runs before the message's own click handler,
	// which toggles the time.
	function onClick(e: MouseEvent) {
		if (tracker.consumeTap()) {
			e.stopImmediatePropagation();
			e.preventDefault();
		}
	}
	// Android's long-press raises a context menu; so does a held pen. Neither belongs here.
	function onContext(e: Event) {
		if (lastPointerType !== 'mouse' && opts.enabled !== false) e.preventDefault();
	}

	node.addEventListener('pointerdown', onDown);
	node.addEventListener('pointermove', onMove);
	node.addEventListener('pointerup', end);
	node.addEventListener('pointercancel', onCancel);
	node.addEventListener('pointerleave', onLeave);
	node.addEventListener('touchend', onTouchEnd, { passive: false });
	node.addEventListener('click', onClick, true);
	node.addEventListener('contextmenu', onContext);

	return {
		update(next: LongPressOptions) {
			opts = next;
		},
		destroy() {
			forgetTap();
			node.removeEventListener('pointerdown', onDown);
			node.removeEventListener('pointermove', onMove);
			node.removeEventListener('pointerup', end);
			node.removeEventListener('pointercancel', onCancel);
			node.removeEventListener('pointerleave', onLeave);
			node.removeEventListener('touchend', onTouchEnd);
			node.removeEventListener('click', onClick, true);
			node.removeEventListener('contextmenu', onContext);
		},
	};
}
