// assetReads.ts
// A read of the whole asset list, kept from putting an older asset over what the socket has said since.
//
// The page replaces its assets wholesale from an HTTP read (the first load and every resync, and
// `refreshPlans` after a plan action), while the socket changes them one at a time
// (`asset.leveraged`, `asset.destroyed`, ...). The two are separate connections, so a read the
// server answered BEFORE an event can reach the page AFTER it. Applied as it stands, it puts the
// asset back as it was, and nothing says so again: the roll's list lost "carol · interfere · no dice
// left" this way, because her assets read as unleveraged once more (the roller's own cast runs
// `refreshPlans`, and carol's leverage calls follow at once). The recurring bug shape is "a slow
// fetch can land after the WebSocket patch and roll the panel back" (DECISIONS, Recurring bug shapes).
//
// The rule is per asset, and it is decided in the tick that assigns the answer, not when the answer
// lands (a page's other reads may hold the assignment back, and events keep arriving until it runs):
//
//  - an asset the socket has changed since the read went out keeps the screen's copy: the event is the
//    server's word on it, and the answer may predate it;
//  - every other asset comes from the answer, which is the only place that can say what no event did;
//  - an asset only the screen has stays: assets are never removed (a destroyed one stays, flagged), so
//    one the answer lacks is newer than the read, whether an event brought it or the page appended it
//    itself (the Prologue's closing does, and its event then finds it held and changes nothing).
//
// So nothing is read again, nothing waits, and a failed read changes nothing. Two reads in flight:
// the one that went out last wins, whichever lands last (an older answer landing after a newer one
// was applied would take back an asset the newer one brought). Pure (no Svelte), so the page, the
// socket's context and the tests share one rule.

import type { Asset } from '#lib/api/index.js';

export interface AssetReads {
	/** The socket (any writer that is not a read) replaced the list `before` with `after`: every asset
	 *  that is new or no longer the same object counts as changed just now. */
	wrote(before: Asset[], after: Asset[]): void;
	/** A read of the whole list is going out. Keep the ticket, and give it to `land`. */
	send(): number;
	/** The list to put on screen for the read's answer, given what is on screen right now, or null to
	 *  leave the screen alone (a newer read has been applied already). Call it in the tick that assigns. */
	land(ticket: number, answer: Asset[], onScreen: Asset[]): Asset[] | null;
}

export function createAssetReads(): AssetReads {
	// One clock for sends and writes, so "changed after the read went out" is a comparison.
	let clock = 0;
	let applied = 0;
	const changedAt = new Map<number, number>();
	return {
		wrote(before, after) {
			clock++;
			const was = new Map(before.map((a) => [a.id, a]));
			for (const a of after) if (was.get(a.id) !== a) changedAt.set(a.id, clock);
		},
		send() {
			return ++clock;
		},
		land(ticket, answer, onScreen) {
			if (ticket < applied) return null;
			applied = ticket;
			const since = (id: number) => (changedAt.get(id) ?? 0) > ticket;
			const held = new Map(onScreen.map((a) => [a.id, a]));
			const merged = answer.map((a) => (since(a.id) ? (held.get(a.id) ?? a) : a));
			const read = new Set(answer.map((a) => a.id));
			for (const a of onScreen) if (!read.has(a.id)) merged.push(a);
			return merged;
		},
	};
}
