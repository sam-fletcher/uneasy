import { describe, expect, it } from 'vitest';
import type { Asset } from '#lib/api/index.js';
import { isNeedlesslyAtRisk } from '#lib/assetRisk.js';
import {
	addBlockedReason,
	canAddPlayerMarginalia,
	marginaliaRoomOpensIn,
	playerMarginaliaCap,
	roomKeptMessage,
} from './marginaliaCap';

// The cases below are mirrored in game/prologue_marginalia_cap_test.go: the retinue's "+" and the
// server must agree on every one. If you add a case, add it there too.
describe('playerMarginaliaCap', () => {
	const cases: [string, boolean, boolean, number, number][] = [
		['card asset, round 1', true, true, 1, 2],
		['card asset, round 2', true, true, 2, 2],
		['card asset, round 3', true, true, 3, 3],
		['card asset, every claim made (Closing)', true, true, 0, 4],
		['card asset, choosing over', true, false, 0, 4],
		['card asset, choosing over but a stray round', true, false, 1, 4],
		['tile asset, round 1', false, true, 1, 4],
		['tile asset, round 3', false, true, 3, 4],
		['tile asset, outside the Prologue', false, false, 0, 4],
	];
	for (const [name, card, open, round, want] of cases) {
		it(name, () => expect(playerMarginaliaCap(card, open, round)).toBe(want));
	}
});

describe('canAddPlayerMarginalia', () => {
	const cases: [string, number, boolean, boolean, number, boolean][] = [
		['card, round 1, 1 note', 1, true, true, 1, true],
		['card, round 1, 2 notes', 2, true, true, 1, false],
		['card, round 2, 1 note', 1, true, true, 2, true],
		['card, round 2, 2 notes', 2, true, true, 2, false],
		['card, round 2, 3 notes', 3, true, true, 2, false],
		['card, round 3, 2 notes', 2, true, true, 3, true],
		['card, round 3, 3 notes', 3, true, true, 3, false],
		['card, Closing, 3 notes', 3, true, true, 0, true],
		['card, Closing, 4 notes', 4, true, true, 0, false],
		['card, choosing over, 3 notes', 3, true, false, 0, true],
		['tile, round 1, 3 notes', 3, false, true, 1, true],
		['tile, round 1, 4 notes', 4, false, true, 1, false],
		['tile, round 3, 3 notes', 3, false, true, 3, true],
		['card, round 1, 4 notes (a parked game)', 4, true, true, 1, false],
	];
	for (const [name, total, card, open, round, want] of cases) {
		it(name, () => expect(canAddPlayerMarginalia(total, card, open, round)).toBe(want));
	}
});

describe('marginaliaRoomOpensIn and the reason it gives', () => {
	const lead = 'Room kept for the story of a take: ';
	const cases: [string, number, number, number, string][] = [
		['2 notes in round 1: round 3', 2, 1, 3, `${lead}opens in round 3`],
		['2 notes in round 2: round 3', 2, 2, 3, `${lead}opens in round 3`],
		['3 notes in round 2: the end of the rounds', 3, 2, 0, `${lead}opens when the rounds end`],
		['3 notes in round 1: the end of the rounds', 3, 1, 0, `${lead}opens when the rounds end`],
		['3 notes in round 3: the end of the rounds', 3, 3, 0, `${lead}opens when the rounds end`],
		['4 notes (a parked game) in round 1: the end of the rounds', 4, 1, 0, `${lead}opens when the rounds end`],
	];
	for (const [name, total, round, want, message] of cases) {
		it(name, () => {
			expect(marginaliaRoomOpensIn(total, round)).toBe(want);
			expect(roomKeptMessage(total, round)).toBe(message);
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
