import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import type { Asset } from '#lib/api/index.js';
import { isNeedlesslyAtRisk } from '#lib/assets/assetRisk.js';
import {
	addBlockedReason,
	canAddPlayerMarginalia,
	marginaliaRoomOpensIn,
	playerMarginaliaCap,
	roomKeptMessage,
} from './marginaliaCap';

// The case tables are shared with the server's copy of the cap (prologue_marginalia_cap_test.go
// reads the same file), so the retinue's "+" and the server cannot drift apart: change a case there
// and both suites see it.
const shared: {
	cap: { name: string; card: boolean; open: boolean; round: number; want: number }[];
	canAdd: { name: string; total: number; card: boolean; open: boolean; round: number; want: boolean }[];
	roomOpens: { name: string; total: number; round: number; opens_in: number; message: string }[];
} = JSON.parse(readFileSync(new URL('../../../../game/testdata/marginalia_cap_cases.json', import.meta.url), 'utf8'));

describe('playerMarginaliaCap (the case table shared with the server)', () => {
	it('has cases', () => expect(shared.cap.length).toBeGreaterThan(0));
	for (const c of shared.cap) {
		it(c.name, () => expect(playerMarginaliaCap(c.card, c.open, c.round)).toBe(c.want));
	}
});

describe('canAddPlayerMarginalia (the case table shared with the server)', () => {
	it('has cases', () => expect(shared.canAdd.length).toBeGreaterThan(0));
	for (const c of shared.canAdd) {
		it(c.name, () => expect(canAddPlayerMarginalia(c.total, c.card, c.open, c.round)).toBe(c.want));
	}
});

describe('marginaliaRoomOpensIn and the reason it gives (the case table shared with the server)', () => {
	it('has cases', () => expect(shared.roomOpens.length).toBeGreaterThan(0));
	for (const c of shared.roomOpens) {
		it(c.name, () => {
			expect(marginaliaRoomOpensIn(c.total, c.round)).toBe(c.opens_in);
			expect(roomKeptMessage(c.total, c.round)).toBe(c.message);
		});
	}
});

function asset(total: number, card: boolean, torn = 0): Pick<Asset, 'marginalia' | 'linked_card_suit'> {
	return {
		linked_card_suit: card ? 'H' : null,
		marginalia: Array.from({ length: total }, (_, i) => ({
			position: i + 1,
			is_torn: i < torn,
		})) as Asset['marginalia'],
	};
}

describe('addBlockedReason', () => {
	it('blocks a card asset at its cap and says when it opens', () => {
		expect(addBlockedReason(asset(2, true), 1)).toMatch(/opens in round 3$/);
		expect(addBlockedReason(asset(2, true), 2)).toMatch(/opens in round 3$/);
		expect(addBlockedReason(asset(3, true), 2)).toMatch(/opens when the rounds end$/);
		expect(addBlockedReason(asset(3, true), 3)).toMatch(/opens when the rounds end$/);
	});
	it('leaves a card asset below its cap alone', () => {
		expect(addBlockedReason(asset(1, true), 1)).toBeNull();
		expect(addBlockedReason(asset(2, true), 3)).toBeNull();
	});
	it('never caps a tile asset, the main character or a game outside the choosing', () => {
		expect(addBlockedReason(asset(3, false), 1)).toBeNull();
		expect(addBlockedReason(asset(3, true), null)).toBeNull();
		expect(addBlockedReason(asset(3, true), 0)).toBeNull();
	});
	it('says nothing of a full asset: it has no "+"', () => {
		expect(addBlockedReason(asset(4, true), 1)).toBeNull();
	});
});

// The at-risk helpers answer "can the owner still fill a slot to shore this up?". A card asset the
// cap blocks has at least two notes, and nothing tears during the choosing, so it is never at risk:
// the blocked "+" never sits beside an "add one: one break could destroy it" nudge.
describe('a capped card asset is never needlessly at risk', () => {
	for (const round of [1, 2, 3]) {
		for (let total = 0; total <= 4; total++) {
			if (addBlockedReason(asset(total, true), round) == null) continue;
			it(`round ${round}, ${total} notes`, () => {
				expect(isNeedlesslyAtRisk({ ...asset(total, true), is_destroyed: false } as Asset)).toBe(false);
			});
		}
	}
});
