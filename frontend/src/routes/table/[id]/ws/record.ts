// The Public Record and the long-form records beside it.

import { createRecordEditableReads, NOTHING_EDITABLE, type RecordEditable } from '#lib/record/recordEditable.js';
import { getRecordEditable } from '#lib/api/index.js';
import type { WSContext } from './context.js';

/** One clock per table page for the reads of what the viewer may edit (#lib/record/recordEditable). */
const editableReadSets = new WeakMap<WSContext, ReturnType<typeof createRecordEditableReads>>();
function editableReads(ctx: WSContext) {
	let reads = editableReadSets.get(ctx);
	if (!reads) {
		reads = createRecordEditableReads();
		editableReadSets.set(ctx, reads);
	}
	return reads;
}

/** A read that says what the viewer may edit is going out: call what this returns with its answer. A
 *  read that failed, or brought none, changes nothing. */
export function startEditableRead(ctx: WSContext): (answer: RecordEditable | undefined) => void {
	const reads = editableReads(ctx);
	const ticket = reads.send();
	return (answer) => {
		if (answer && reads.land(ticket)) ctx.recordEditable = answer;
	};
}

/** An entry was added, and it may be one this player typed: the event is the whole table's, so it
 *  can't say. */
export function refetchRecordEditable(ctx: WSContext) {
	const land = startEditableRead(ctx);
	getRecordEditable(ctx.gameID)
		.then((d) => land(d.record_editable))
		.catch(() => {});
}

/** The row ended, so nothing on the record can be edited: a new row starts with nothing written on
 *  it, and what is written on it arrives as its own event. */
export function closeRecordEditing(ctx: WSContext) {
	editableReads(ctx).rowEnded();
	ctx.recordEditable = NOTHING_EDITABLE;
}
