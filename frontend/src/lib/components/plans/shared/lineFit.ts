// Whether a line of text is cut: wider than the room it has, so the browser
// shows an ellipsis. FinishedStep asks this of its text on the device.
//
// The text of an OPEN line wraps to show all of it, and a wrapped line is never
// wider than its box, so "scrollWidth > clientWidth" would say it fits. So the
// question is always asked of the line as if it were one line: this sets
// `white-space: nowrap` for the length of the measurement and puts the old value
// back before anything is drawn. It reads the same whether the line is open or
// shut, which is what lets an open line notice that the window has grown until
// it fits.

/** The part of an element this reads and writes: a real HTMLElement fits it. */
export interface Measurable {
	scrollWidth: number;
	clientWidth: number;
	style: { whiteSpace: string };
}

export function isCut(el: Measurable): boolean {
	const was = el.style.whiteSpace;
	el.style.whiteSpace = 'nowrap';
	const cut = el.scrollWidth > el.clientWidth;
	el.style.whiteSpace = was;
	return cut;
}
