// listReads.ts
// A read of a whole list, kept from putting an older entry back over what the page learned since.
//
// The table page replaces several lists wholesale from an HTTP read (the first load, every resync, and
// `refreshPlans` after a plan action, or a refetch an event asks for) while other writers change them
// entry by entry: the socket's events (`asset.leveraged`), the page's own patches (a spent banked die),
// and other reads. The connections are separate, so a read the server answered BEFORE a change can reach
// the page AFTER it. Assigned as it stands, it puts the entry back as it was, and nothing says so again:
// the roll's list lost "carol · interfere · no dice left" this way, because her assets read as
// unleveraged once more. The recurring bug shape is "a slow fetch can land after the WebSocket patch and
// roll the panel back" (DECISIONS, Recurring bug shapes).
//
// The rule is per entry, and it is decided in the tick that assigns the answer, not when the answer
// lands (the page's other reads may hold the assignment back, and changes keep arriving until it runs).
// A read takes a ticket as it goes out, with the list as it stood then; where it assigns, an entry that is
// no longer the same object as at the ticket was changed since, by whoever, so:
//
//  - an entry changed since keeps the screen's copy, or stays out if the screen dropped it: the change is
//    the newer word, and the answer may predate it;
//  - an entry only the screen has, which was added since, stays;
//  - every other entry comes from the answer, which is the only place that can say what no change did:
//    that includes an entry the answer lacks, which goes. So a list whose entries are never removed (the
//    assets) and one whose entries are (a spent die, a cleared token) use the same rule;
//  - of two reads in flight, the one that went out last wins, whichever lands last: an older answer
//    landing after a newer one was assigned would take back what the newer one brought.
//
// Nothing is read again, so nothing waits, and a failed read changes nothing. Changes are noticed by
// comparing objects (every writer here replaces the entries it changes, as `{ ...a, x }` or a new list
// does), so no writer has to say anything. Pure (no Svelte), so the page, the socket's handlers and the
// tests share one rule.

import type { Asset, BankedDie, PlanToken, RecordRow, Secret } from '#lib/api/index.js';

export interface ListReads<T> {
	/** A read of the whole list is going out; `onScreen` is the list as it is now. Keep the ticket and
	 *  give it to `land`. */
	send(onScreen: readonly T[]): ReadTicket<T>;
	/** The list to put on screen for the read's answer, given what is on screen right now, or null to
	 *  leave the screen alone (a newer read has been assigned already). Call it in the tick that assigns. */
	land(ticket: ReadTicket<T>, answer: readonly T[], onScreen: readonly T[]): T[] | null;
}

export interface ReadTicket<T> {
	readonly n: number;
	readonly atSend: ReadonlyMap<string | number, T>;
}

export function createListReads<T>(keyOf: (entry: T) => string | number): ListReads<T> {
	let sent = 0;
	let assigned = 0;
	const byKey = (list: readonly T[]) => new Map(list.map((e) => [keyOf(e), e] as const));
	return {
		send(onScreen) {
			return { n: ++sent, atSend: byKey(onScreen) };
		},
		land(ticket, answer, onScreen) {
			if (ticket.n < assigned) return null;
			assigned = ticket.n;
			const held = byKey(onScreen);
			const changed = (key: string | number) => held.get(key) !== ticket.atSend.get(key);
			const merged: T[] = [];
			const read = new Set<string | number>();
			for (const entry of answer) {
				const key = keyOf(entry);
				read.add(key);
				if (!changed(key)) merged.push(entry);
				else if (held.has(key)) merged.push(held.get(key) as T);
			}
			for (const entry of onScreen) {
				const key = keyOf(entry);
				if (!read.has(key) && changed(key)) merged.push(entry);
			}
			return merged;
		},
	};
}

/** The table page's lists that a read replaces whole, each with its own tickets. */
export function createTableReads() {
	return {
		assets: createListReads<Asset>((a) => a.id),
		secrets: createListReads<Secret>((s) => s.id),
		bankedDice: createListReads<BankedDie>((d) => d.id),
		planTokens: createListReads<PlanToken>((t) => `${t.plan_type}:${t.player_id}`),
		recordRows: createListReads<RecordRow>((r) => r.row_number),
	};
}
