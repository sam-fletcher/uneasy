// holdInPlace.ts — keeps what is on screen where it is across a change that adds, removes or
// resizes something above it.
//
// Call it before the change, and what it returns once the DOM has updated and before the
// browser paints. The scrolling box scrolls by however far the thing moved. Where it cannot
// scroll that far (a short page, or one already near its top or foot) it goes as far as it can
// and the thing moves the rest of the way.
//
// `scroller` is the box that scrolls; with none, the window does (the profile page). The table
// scrolls inside its play pane, not the window.
//
// The browser's own scroll anchoring is off for the change, so this is the one correction made,
// whatever the engine does: Chromium's would correct it a second time.

/** The top and bottom edges of what is in view. */
function viewOf(scroller: Element | null): { top: number; bottom: number } {
	return scroller ? scroller.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
}

/** Turns anchoring off and returns what scrolls by the first of `marks` still on the page. */
function holdMarks(marks: (() => number | null)[], scroller: HTMLElement | null): () => void {
	const befores = marks.map((mark) => mark());
	const box = scroller ?? document.documentElement;
	box.style.overflowAnchor = 'none';
	return () => {
		for (const [i, mark] of marks.entries()) {
			const before = befores[i];
			const after = mark();
			if (before == null || after == null) continue;
			(scroller ?? window).scrollBy({ top: after - before, behavior: 'instant' });
			break;
		}
		box.style.removeProperty('overflow-anchor');
	};
}

/** Holds one control, named by selector or given. One that is off screen is left alone: the
 *  player is looking at something else. */
export function holdInPlace(target: string | Element, scroller: HTMLElement | null = null): () => void {
	// A selector is looked up again after the change, which may have redrawn the control. An
	// element is the same one, or gone.
	const rect = () => {
		if (typeof target === 'string') return document.querySelector(target)?.getBoundingClientRect();
		return target.isConnected ? target.getBoundingClientRect() : undefined;
	};
	const before = rect();
	const view = viewOf(scroller);
	if (!before || before.bottom <= view.top || before.top >= view.bottom) return () => {};
	return holdMarks([() => rect()?.top ?? null], scroller);
}

/** Holds whatever is at the top of `scroller`: of everything that starts in view, the first that
 *  is still there after the change. For a change the viewer did not make, where nobody can say
 *  beforehand what will survive it.
 *
 *  `titles` names what counts from the first pixel showing: one of those cut off by the top edge
 *  comes before everything else. Not every straddling element can, because a container that
 *  straddles always survives, and its top says nothing about what the viewer sees. */
export function holdTop(scroller: HTMLElement, titles: string): () => void {
	const view = viewOf(scroller);
	const marks: (() => number | null)[] = [];
	for (const el of scroller.querySelectorAll('*')) {
		const r = el.getBoundingClientRect();
		if (r.height === 0 || r.top >= view.bottom) continue;
		const mark = () => (el.isConnected ? el.getBoundingClientRect().top : null);
		if (r.top >= view.top - 0.5) marks.push(mark);
		else if (r.bottom > view.top && el.matches(titles)) marks.unshift(mark);
	}
	return marks.length === 0 ? () => {} : holdMarks(marks, scroller);
}
