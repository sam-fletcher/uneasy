// holdInPlace.ts — keeps a control where it is on screen across a change that adds or removes
// something above it.
//
// Call it before the change, and what it returns once the DOM has updated. The page scrolls by
// however far the control moved. Where it cannot scroll that far (a short page, or one already
// near its top) it goes as far as it can and the control moves the rest of the way. A control
// that is off screen is left alone: the player is looking at something else.
//
// The browser's own scroll anchoring is off for the change, so this is the one correction made,
// whatever the engine does. Chromium gets by without that; the others have not been tried.

export function holdInPlace(selector: string): () => void {
	const find = () => document.querySelector(selector)?.getBoundingClientRect();
	const before = find();
	if (!before || before.bottom <= 0 || before.top >= window.innerHeight) return () => {};
	const root = document.documentElement;
	root.style.overflowAnchor = 'none';
	return () => {
		const after = find();
		if (after) window.scrollBy({ top: after.top - before.top, behavior: 'instant' });
		root.style.removeProperty('overflow-anchor');
	};
}
