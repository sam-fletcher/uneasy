// Which ANY a "+" or a "−" moves. The player spends ANY as a count, so which one is not theirs
// to see: it is chosen here, deterministically, so a tap always does the same thing and the
// commit route can stay as it is (it still receives ids). ANY are all alike once there are no card
// weights, so the order only has to be fixed, not meaningful.
//
// A key is refund.ts's rankKey: a heart's card id, or a no-asset ANY's negated row id.

import type { PlayerCardRow, PrologueSlotAnyRow } from '#lib/api/index.js';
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
