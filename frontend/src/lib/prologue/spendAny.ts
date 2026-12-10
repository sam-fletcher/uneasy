// Which ANY a "+" or a "−" moves. The player spends ANY as a count, so which one is not theirs
// to see: it is chosen here, deterministically, so a tap always does the same thing and the
// commit route can stay as it is (it still receives ids). ANY are all alike once there are no card
// weights, so the order only has to be fixed, not meaningful.
//
// A key is refund.ts's rankKey: a heart's card id, or a no-asset ANY's negated row id.

import type { CommittedHeart, PlayerCardRow, PrologueSlotAnyRow, PrologueTrack } from '#lib/api/index.js';
import { rankKey } from './refund.js';

/** Every ANY a player holds, in the order they are spent: hearts by id, then no-asset ANY by id. */
export function spendOrder(
	cards: readonly Pick<PlayerCardRow, 'id' | 'card_suit'>[],
	slotAnys: readonly Pick<PrologueSlotAnyRow, 'id'>[],
): number[] {
	return [
		...cards
			.filter((c) => c.card_suit === 'H')
			.map((c) => c.id)
			.sort((a, b) => a - b)
			.map((id) => rankKey({ card_id: id, slot: false })),
		...slotAnys
			.map((s) => s.id)
			.sort((a, b) => a - b)
			.map((id) => rankKey({ card_id: id, slot: true })),
	];
}

/** The ANY a "+" places: the first one in spend order that is neither placed here nor locked. */
export function keyToPlace(order: readonly number[], placed: ReadonlySet<number>, locked: ReadonlySet<number>) {
	return order.find((k) => !placed.has(k) && !locked.has(k));
}

/** The ANY a "−" takes back: the last one placed here, so the first ones placed stay. */
export function keyToTakeBack(order: readonly number[], placed: ReadonlySet<number>) {
	return [...order].reverse().find((k) => placed.has(k));
}

/** What a "+" (1) or a "−" (-1) on the live track does, from what the viewer holds and has
 *  placed: the ANY to put there, or take back. ANY locked into a track that has resolved are never
 *  picked. `null` when there is nothing to move. One function the hand just forwards its props to,
 *  so the locked set cannot be forgotten at the call site. */
export function stepSpend(
	delta: 1 | -1,
	cards: readonly Pick<PlayerCardRow, 'id' | 'card_suit'>[],
	slotAnys: readonly Pick<PrologueSlotAnyRow, 'id'>[],
	committed: readonly CommittedHeart[],
	activeTrack: PrologueTrack,
	resolvedTracks: ReadonlySet<PrologueTrack>,
): { kind: 'commit' | 'retract'; key: number } | null {
	const order = spendOrder(cards, slotAnys);
	const placed = new Set<number>();
	const locked = new Set<number>();
	for (const h of committed) {
		const key = rankKey(h);
		if (h.track === activeTrack) placed.add(key);
		else if (resolvedTracks.has(h.track)) locked.add(key);
	}
	if (delta === 1) {
		const key = keyToPlace(order, placed, locked);
		return key === undefined ? null : { kind: 'commit', key };
	}
	const key = keyToTakeBack(order, placed);
	return key === undefined ? null : { kind: 'retract', key };
}
