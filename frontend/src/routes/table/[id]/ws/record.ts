// The Public Record and the long-form records beside it: scene entries, arrivals, laws, treaties,
// truths and rumors, and what of them the viewer may edit.

import { EventTypes } from '#lib/sync/ws.js';
import { createRecordEditableReads, NOTHING_EDITABLE, type RecordEditable } from '#lib/record/recordEditable.js';
import { getRecordEditable } from '#lib/api/index.js';
import type { SceneEntry, LateArrival, Law, Treaty, Truth, Rumor } from '#lib/api/index.js';
import type { WSContext, Handler, Handlers } from './context.js';

const fileArrival: Handler = (ctx, msg) => {
	const { arrival } = msg.payload as { arrival: LateArrival };
	ctx.recordRows = ctx.recordRows.map((row) => {
		if (row.row_number !== arrival.row_number) return row;
		const others = (row.arrivals ?? []).filter((a) => a.id !== arrival.id);
		return { ...row, arrivals: [...others, arrival].sort((a, b) => a.id - b.id) };
	});
};

export const recordHandlers = {
	[EventTypes.SceneEntryCreated](ctx, msg) {
		const entry = msg.payload.entry as SceneEntry;
		ctx.recordRows = ctx.recordRows.map((row) =>
			row.row_number === entry.row_number
				? { ...row, entries: row.entries.find((e) => e.id === entry.id) ? row.entries : [...row.entries, entry] }
				: row,
		);
	},
	[EventTypes.ArrivalScheduled]: fileArrival,
	[EventTypes.ArrivalArrived]: fileArrival,
	[EventTypes.LawEnacted](ctx, msg) {
		const { law } = msg.payload as { law: Law };
		if (law) {
			const idx = ctx.laws.findIndex((l) => l.id === law.id);
			ctx.laws = idx >= 0 ? ctx.laws.map((l) => (l.id === law.id ? law : l)) : [...ctx.laws, law];
			refetchRecordEditable(ctx);
		}
	},
	[EventTypes.TreatyAgreed](ctx, msg) {
		// Peace terms agreed by everyone in a war, kept on the Laws tab. Public,
		// so every client gets the frame; replacing by id keeps a replay harmless.
		const { treaty } = msg.payload as { treaty: Treaty };
		if (treaty) {
			const idx = ctx.treaties.findIndex((t) => t.id === treaty.id);
			ctx.treaties = idx >= 0 ? ctx.treaties.map((t) => (t.id === treaty.id ? treaty : t)) : [...ctx.treaties, treaty];
		}
	},
	[EventTypes.TruthDeclared](ctx, msg) {
		// A truth, listed on the Rumors tab: what a Seek Answers preparer learned before
		// the roll, a declared truth, a truthful answer, or Spread Propaganda's changes to
		// society. Public; replacing by id keeps a replay harmless.
		const { truth } = msg.payload as { truth: Truth };
		if (truth) {
			const idx = ctx.truths.findIndex((t) => t.id === truth.id);
			ctx.truths = idx >= 0 ? ctx.truths.map((t) => (t.id === truth.id ? truth : t)) : [...ctx.truths, truth];
			refetchRecordEditable(ctx);
		}
	},
	[EventTypes.TruthUpdated](ctx, msg) {
		const { truth } = msg.payload as { truth: Truth };
		if (truth) ctx.truths = ctx.truths.map((t) => (t.id === truth.id ? truth : t));
	},
	[EventTypes.LawUpdated](ctx, msg) {
		const { law } = msg.payload as { law: Law };
		if (law) ctx.laws = ctx.laws.map((l) => (l.id === law.id ? law : l));
	},
	[EventTypes.RumorCreated](ctx, msg) {
		const { rumor } = msg.payload as { rumor: Rumor };
		if (rumor) {
			const idx = ctx.rumors.findIndex((r) => r.id === rumor.id);
			ctx.rumors = idx >= 0 ? ctx.rumors.map((r) => (r.id === rumor.id ? rumor : r)) : [...ctx.rumors, rumor];
			refetchRecordEditable(ctx);
		}
	},
	[EventTypes.RumorUpdated](ctx, msg) {
		const { rumor } = msg.payload as { rumor: Rumor };
		if (rumor) ctx.rumors = ctx.rumors.map((r) => (r.id === rumor.id ? rumor : r));
	},
} satisfies Handlers;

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
function refetchRecordEditable(ctx: WSContext) {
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
