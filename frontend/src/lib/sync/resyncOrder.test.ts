import { describe, expect, it } from 'vitest';
import { createResyncOrder } from './resyncOrder';

// Two resyncs out at once, in each order they can finish. "Older" is the one sent first.
describe('createResyncOrder: the row state', () => {
	it('the older lands last: the newer’s row state stands', () => {
		const order = createResyncOrder();
		const older = order.send();
		const newer = order.send();
		expect(order.landRow(newer)).toBe(true);
		expect(order.landRow(older), 'the older one’s answer is dropped').toBe(false);
	});

	it('the older lands first: the newer then writes over it', () => {
		const order = createResyncOrder();
		const older = order.send();
		const newer = order.send();
		expect(order.landRow(older)).toBe(true);
		expect(order.landRow(newer)).toBe(true);
	});

	it('the newer fails: it never lands, and the older one’s answer still counts', () => {
		const order = createResyncOrder();
		const older = order.send();
		order.send(); // the newer, which fails and so never lands
		expect(order.landRow(older)).toBe(true);
	});

	it('a live row state written while the resync was out outranks it; a resync sent after does not', () => {
		const order = createResyncOrder();
		const out = order.send();
		order.rowWritten();
		expect(order.landRow(out), 'the event is newer than the read').toBe(false);
		const after = order.send();
		expect(order.landRow(after)).toBe(true);
	});

	it('a row state written before the resync went out is older than it', () => {
		const order = createResyncOrder();
		order.rowWritten();
		expect(order.landRow(order.send())).toBe(true);
	});

	it('an older resync does not write a row state over a newer one that landed the endgame, which has none', () => {
		const order = createResyncOrder();
		const older = order.send();
		const newer = order.send();
		order.landNoRow(newer);
		expect(order.landRow(older)).toBe(false);
	});
});

describe('createResyncOrder: the first round', () => {
	it('is judged against the newest that landed, in every order', () => {
		const order = createResyncOrder();
		const older = order.send();
		const newer = order.send();
		expect(order.landRound(newer)).toBe(true);
		expect(order.landRound(older), 'the older lands last').toBe(false);

		const again = createResyncOrder();
		const a = again.send();
		const b = again.send();
		expect(again.landRound(a)).toBe(true);
		expect(again.landRound(b), 'the older lands first').toBe(true);

		const failed = createResyncOrder();
		const c = failed.send();
		failed.send();
		expect(failed.landRound(c), 'the newer failed').toBe(true);
	});

	it('is separate from the row state: a newer resync that landed one can still leave the other', () => {
		const order = createResyncOrder();
		const older = order.send();
		const newer = order.send();
		expect(order.landRound(newer)).toBe(true);
		// The newer one's row state never lands (its reads failed after the round): the older one's counts.
		expect(order.landRow(older)).toBe(true);
	});
});
