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

// `spare` is the room the line's own chevron is taking right now (its width and
// the gap beside it), which the line would have back as plain text. A cut line
// gets a chevron, and the chevron narrows the text; measured against that narrower
// box, a line that would fit plain stays cut for good (a button because it is cut,
// cut because it is a button). Counting the chevron's room makes the answer the
// same however the line arrived at its width: opened fresh, or shrunk from a
// wider window.
export function isCut(el: Measurable, spare = 0): boolean {
	const was = el.style.whiteSpace;
	el.style.whiteSpace = 'nowrap';
	const cut = el.scrollWidth > el.clientWidth + spare;
	el.style.whiteSpace = was;
	return cut;
}
