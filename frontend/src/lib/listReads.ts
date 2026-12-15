// listReads.ts
// A read of a whole list, kept from putting an older list over what the page learned since.
//
// The table page replaces several lists wholesale from an HTTP read (the first load, every resync,
// `refreshPlans` after a plan action, or a refetch an event asks for) while other writers change them:
// the socket's events (`asset.leveraged`), the page's own patches (a spent banked die), and other reads.
// The connections are separate, so a read the server answered BEFORE a change can reach the page AFTER
// it. Assigned as it stands, it puts the entry back as it was, and nothing says so again: the roll's list
// lost "carol · interfere · no dice left" this way, because her assets read as unleveraged once more.
// The recurring bug shape is "a slow fetch can land after the WebSocket patch and roll the panel back"
// (DECISIONS, Recurring bug shapes).
//
// What rule a list needs follows from who writes it, and the rule is applied in the tick that assigns the
// answer, not when the answer lands (the page's other reads may hold the assignment back, and changes keep
// arriving until it runs):
//
//  - A list only reads write (the visible secrets, the plan tokens; an event asks for them again): the
//    newest-started read wins, whichever lands last. An older answer landing after a newer one was
//    assigned would take back what the newer brought. That is the whole rule (`createNewestReads`).
//  - A list a change also patches entry by entry (assets and the record's rows by the socket, the banked
//    dice by the page's spend): whoever patches says so with `wrote(before, after)`; a read's own
//    assignment is not a change, so it is never said. An entry changed since the read went out keeps the
//    screen's copy, and the rest comes from the answer (`createMarkedReads`). A read's own assignment
//    must not count as a change: assigning A replaces every object, and B, landing next, would take every
//    entry for one changed since and keep A's older copy.
//
// Nothing is read again, so nothing waits, and a failed read changes nothing. Pure (no Svelte), so the
// page, the socket's handlers and the tests share one rule.

import type { Asset, BankedDie, PlanToken, RecordRow, Secret } from '#lib/api/index.js';

export interface ReadRule<T> {
	/** A read of the whole list is going out; `onScreen` is the list as it is now. Keep the ticket and
	 *  give it to `land`. */
	send(onScreen: readonly T[]): number;
	/** The list to put on screen for the read's answer, given what is on screen right now, or null to
	 *  leave the screen alone. Call it in the tick that assigns. */
	land(ticket: number, answer: readonly T[], onScreen: readonly T[]): T[] | null;
}

export interface MarkedReads<T> extends ReadRule<T> {
	/** A change that is not a read replaced the list `before` with `after`: every entry that is new,
	 *  gone or no longer the same object counts as changed just now. */
	wrote(before: readonly T[], after: readonly T[]): void;
}

/** For a list only whole reads write: the answer of the read that went out last wins. */
export function createNewestReads<T>(): ReadRule<T> {
	let sent = 0;
	let assigned = 0;
	return {
		send: () => ++sent,
		land(ticket, answer) {
			if (ticket < assigned) return null;
			assigned = ticket;
			return [...answer];
		},
	};
}

/**
 * For a list that changes also patch.
 *
 * `screenOnly` says what an entry the answer lacks and the screen has is:
 *  - 'keep': newer than the read, whoever added it, so it stays. For a list whose entries are never
 *    removed (assets: a destroyed one stays, flagged; the record's rows). The Prologue's closing appends
 *    a peer to the assets itself, and an older read must not take it back.
 *  - 'changed': it stays only if a change since the read went out put it there; otherwise the server no
 *    longer lists it and it goes. For a list whose entries do go (a spent banked die).
 */
export function createMarkedReads<T>(
	keyOf: (entry: T) => string | number,
	screenOnly: 'keep' | 'changed',
	/** How an entry changed since and also in the answer comes out: the screen's copy unless this says
	 *  how to combine the two (a record row holds entries of its own, which the answer may add to). */
	combine: (screen: T, answer: T) => T = (screen) => screen,
): MarkedReads<T> {
	// One clock for sends and changes, so "changed after the read went out" is a comparison.
	let clock = 0;
	let assigned = 0;
	const changedAt = new Map<string | number, number>();
	return {
		wrote(before, after) {
			clock++;
			const was = new Map(before.map((e) => [keyOf(e), e] as const));
			const now = new Set<string | number>();
			for (const e of after) {
				const key = keyOf(e);
				now.add(key);
				if (was.get(key) !== e) changedAt.set(key, clock);
			}
			for (const key of was.keys()) if (!now.has(key)) changedAt.set(key, clock);
		},
		send: () => ++clock,
		land(ticket, answer, onScreen) {
			if (ticket < assigned) return null;
			assigned = ticket;
			const since = (key: string | number) => (changedAt.get(key) ?? 0) > ticket;
			const held = new Map(onScreen.map((e) => [keyOf(e), e] as const));
			const read = new Set<string | number>();
			const merged: T[] = [];
			for (const entry of answer) {
				const key = keyOf(entry);
				read.add(key);
				if (!since(key)) merged.push(entry);
				else if (held.has(key)) merged.push(combine(held.get(key) as T, entry)); // changed since: the screen's, or gone from it
			}
			for (const entry of onScreen) {
				const key = keyOf(entry);
				if (!read.has(key) && (screenOnly === 'keep' || since(key))) merged.push(entry);
			}
			return merged;
		},
	};
}

/** A record row an event changed: the screen's copy of each entry and plan, plus those only the answer has. */
function combineRow(screen: RecordRow, answer: RecordRow): RecordRow {
	const union = <E extends { id: number }>(held: E[], read: E[]): E[] => {
		const heldById = new Map(held.map((e) => [e.id, e] as const));
		const readIds = new Set(read.map((e) => e.id));
		return [...read.map((e) => heldById.get(e.id) ?? e), ...held.filter((e) => !readIds.has(e.id))];
	};
	return { ...screen, entries: union(screen.entries, answer.entries), plans: union(screen.plans, answer.plans) };
}

/** The table page's lists that a read replaces whole, each with the rule its writers need. */
export function createTableReads() {
	return {
		assets: createMarkedReads<Asset>((a) => a.id, 'keep'),
		recordRows: createMarkedReads<RecordRow>((r) => r.row_number, 'keep', combineRow),
		bankedDice: createMarkedReads<BankedDie>((d) => d.id, 'changed'),
		secrets: createNewestReads<Secret>(),
		planTokens: createNewestReads<PlanToken>(),
	};
}
