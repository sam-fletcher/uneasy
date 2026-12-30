// recordEditable.ts
// What the viewer may edit on the Laws and Rumors tabs now: only what they typed, until the next row
// begins (owner, 2026-12-25: RULINGS, Turns, scenes and the record). The server decides (the view
// record_edit_rights) and tells each player alone, as ids held apart from the entries: the entries are
// broadcast to the whole table alike, and a hidden rumor's writer must not be readable from one.
//
// Two reads bring the ids, the table's load (GET /state) and a small one of their own, asked when an
// entry is added. They take tickets from one clock, so an older answer can't put back what a newer one
// took away, or what a row that has since ended allowed.

export interface RecordEditable {
	law_texts: number[];
	law_addenda: number[];
	rumors: number[];
	truths: number[];
}

export const NOTHING_EDITABLE: RecordEditable = { law_texts: [], law_addenda: [], rumors: [], truths: [] };

export function createRecordEditableReads() {
	let clock = 0;
	let landed = 0;
	return {
		/** A read is going out: keep the ticket for `land`. */
		send: () => ++clock,
		/** May this read's answer be shown? Not once a newer one's has been, or the row has ended since
		 *  it went out. Ask in the tick that assigns. */
		land(ticket: number): boolean {
			if (ticket < landed) return false;
			landed = ticket;
			return true;
		},
		/** The row ended: every read still out is of the row before. */
		rowEnded() {
			landed = ++clock;
		},
	};
}
