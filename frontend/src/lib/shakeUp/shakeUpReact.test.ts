import { describe, expect, it } from 'vitest';
import type { ShakeUpRoundView } from '#lib/api/index.js';
import {
	announcePips,
	landing,
	lineSentence,
	mainLabel,
	movePhrase,
	moveArrows,
	ownPips,
	pastLine,
	payLine,
	roundLine,
	sealedPips,
	settledPips,
	spentIn,
	splitMove,
} from './shakeUpReact';

// The reaction screen's arithmetic, pinned before any markup: what a stepper value does (mirroring the
// server's game.SplitShakeUpMove), what the main button says, and what each line and pip row draws.

describe("splitMove: a raise reaches CAN'T AFFORD, a lower reaches 0, the rest is a counteract", () => {
	it.each([
		['letting it stand', 0, 0, 3, { raise: 0, lower: 0, counterRaises: 0, counterLowers: 0 }],
		['a raise in the middle of the line', 2, 0, 3, { raise: 2, lower: 0, counterRaises: 0, counterLowers: 0 }],
		["a raise up to CAN'T AFFORD, no counteract", 3, 0, 3, { raise: 3, lower: 0, counterRaises: 0, counterLowers: 0 }],
		[
			"a raise past CAN'T AFFORD: the rest answers lowers",
			4,
			0,
			3,
			{ raise: 3, lower: 0, counterRaises: 0, counterLowers: 1 },
		],
		['a lower from 0 is wholly a counteract', -2, 0, 3, { raise: 0, lower: 0, counterRaises: 2, counterLowers: 0 }],
		['a lower in the middle of the line', -1, 2, 3, { raise: 0, lower: 1, counterRaises: 0, counterLowers: 0 }],
		['a lower that runs on past 0', -3, 1, 3, { raise: 0, lower: 1, counterRaises: 2, counterLowers: 0 }],
		[
			"a spend already past CAN'T AFFORD keeps its extra: a raise is all counteract",
			1,
			5,
			3,
			{ raise: 0, lower: 0, counterRaises: 0, counterLowers: 1 },
		],
	])('%s', (_n, move, start, cant, want) => {
		expect(splitMove(move, start, cant)).toEqual(want);
	});
});

// The same table as game/shake_up_test.go TestSplitShakeUpMove_SharedTable. The stepper is drawn from this
// copy of the arithmetic and the server resolves with its own, so a change to one side alone fails a test.
// Edit both tables together. Columns: move, start, CAN'T AFFORD, then raise, lower, counterRaises, counterLowers.
describe('splitMove: the table shared with game.SplitShakeUpMove', () => {
	it.each<[number, number, number, number, number, number, number]>([
		[0, 2, 3, 0, 0, 0, 0],
		[2, 0, 3, 2, 0, 0, 0],
		[-2, 0, 3, 0, 0, 2, 0],
		[2, 1, 3, 2, 0, 0, 0],
		[-2, 1, 3, 0, 1, 1, 0],
		[2, 3, 3, 0, 0, 0, 2],
		[-2, 3, 3, 0, 2, 0, 0],
		[2, 4, 3, 0, 0, 0, 2],
		[-2, 4, 3, 0, 2, 0, 0],
		[4, 1, 3, 2, 0, 0, 2],
		[4, 0, 3, 3, 0, 0, 1],
		[-3, 1, 3, 0, 1, 2, 0],
	])('move %i from %i of %i', (move, start, cant, raise, lower, counterRaises, counterLowers) => {
		expect(splitMove(move, start, cant)).toEqual({ raise, lower, counterRaises, counterLowers });
	});
});

describe('the main button names what the move does, on one line', () => {
	const label = (move: number, start = 0, cant = 3) => mainLabel(splitMove(move, start, cant));
	it('says each of the six forms the decisions name', () => {
		expect(label(0)).toBe('Let it stand');
		expect(label(2)).toBe('Raise by 2');
		expect(label(-2, 3)).toBe('Lower by 2');
		expect(label(-2)).toBe('Counteract up to 2 raises');
		expect(label(-1)).toBe('Counteract up to 1 raise');
		expect(label(-2, 1)).toBe('Lower by 1 & counteract up to 1 raise');
		expect(label(4)).toBe('Raise by 3 & counteract up to 1 lower');
	});
	it('joins with "&", not ", then" (the longer form wraps on a 360px phone)', () => {
		for (const l of [label(-2, 1), label(4)]) expect(l).not.toContain(', then');
	});
	it('names the move in lower case for the line under a picked button', () => {
		expect(movePhrase(splitMove(-2, 0, 3))).toBe('counteract up to 2 raises');
		expect(movePhrase(splitMove(0, 0, 3))).toBe('let it stand');
	});
});

describe("the live round's line: centred where the round started, as far as your tokens reach", () => {
	const none = splitMove(0, 0, 3);
	it("is centred on 0 and reaches your tokens either side in round 1; the spender's pips sit over what she'd pay", () => {
		const l = roundLine({ start: 0, cantAfford: 3, reach: 3, parts: none, playerID: 7 });
		expect(l).toMatchObject({
			kind: 'round',
			centre: 0,
			reach: 3,
			lo: -3,
			hi: 3,
			land: 0,
			ring: null,
			pips: [1, 2],
			cantAfford: 3,
		});
	});
	it('is centred on the extra where a second round started, her pip over the centre', () => {
		const l = roundLine({ start: 1, cantAfford: 3, reach: 2, parts: splitMove(0, 1, 3), playerID: 7 });
		expect(l).toMatchObject({ centre: 1, lo: -1, hi: 3, pips: [1, 2], cantAfford: 3 });
	});
	it("does not draw CAN'T AFFORD when your tokens don't reach it", () => {
		const l = roundLine({ start: 1, cantAfford: 3, reach: 1, parts: none, playerID: 7 });
		expect(l).toMatchObject({ lo: 0, hi: 2, pips: [1, 2], cantAfford: null });
	});
	it('draws a counteract dashed and leaves the centre as the large figure, with no ring', () => {
		const l = roundLine({ start: 0, cantAfford: 3, reach: 3, parts: splitMove(-2, 0, 3), playerID: 7 });
		expect(l.arrows).toEqual([{ from: 0, to: -2, dashed: true, playerID: 7, lane: 'on' }]);
		expect(l).toMatchObject({ land: 0, ring: null });
	});
	it('rings the old stop and makes the new one the large figure when a move shifts the cost', () => {
		const l = roundLine({ start: 0, cantAfford: 3, reach: 3, parts: splitMove(2, 0, 3), playerID: 7 });
		expect(l.arrows).toEqual([{ from: 0, to: 2, dashed: false, playerID: 7, lane: 'on' }]);
		expect(l).toMatchObject({ land: 2, ring: 0 });
	});
	it("draws two heads when a lower runs on into a counteract, and when a raise runs on past CAN'T AFFORD", () => {
		expect(moveArrows(1, splitMove(-2, 1, 3), null).map((a) => [a.from, a.to, a.dashed])).toEqual([
			[1, 0, false],
			[0, -1, true],
		]);
		expect(moveArrows(0, splitMove(4, 0, 3), null).map((a) => [a.from, a.to, a.dashed])).toEqual([
			[0, 3, false],
			[3, 4, true],
		]);
	});
	it('lands where the move puts the cost; a counteract alone moves nothing', () => {
		expect(landing(1, splitMove(-2, 1, 3))).toBe(0);
		expect(landing(0, splitMove(-2, 0, 3))).toBe(0);
	});
});

const round = (
	r: Partial<ShakeUpRoundView> & Pick<ShakeUpRoundView, 'start_extra' | 'end_extra' | 'picks'>,
): ShakeUpRoundView => ({ round: 1, ...r });
const pick = (player_id: number, move: number, start: number, spent: number | null, cant = 3) => {
	const p = splitMove(move, start, cant);
	return {
		player_id,
		move,
		raise: p.raise,
		lower: p.lower,
		counter: p.counterRaises + p.counterLowers,
		counter_against: (p.counterRaises ? 'raises' : p.counterLowers ? 'lowers' : '') as 'raises' | 'lowers' | '',
		spent,
		kept: 0,
	};
};

describe("a finished round's line: centred where it started, as wide as its arrows", () => {
	// bob raised 2; alice counteracted 1 of it: the round started at 0 and ended at 1.
	const r1 = round({ start_extra: 0, end_extra: 1, picks: [pick(2, 2, 0, 2), pick(1, -1, 0, 1)] });
	it('draws raises above, counteracts below, the start ringed and the end the large figure', () => {
		const l = pastLine(r1, 3);
		expect(l).toMatchObject({ kind: 'past', centre: 0, reach: 2, lo: -2, hi: 2, land: 1, ring: 0 });
		expect(l.arrows.map((a) => [a.playerID, a.from, a.to, a.dashed, a.lane])).toEqual([
			[2, 0, 2, false, 'above'],
			[1, 2, 1, true, 'below'],
		]);
	});
	it('rings nothing when the round ended where it started', () => {
		const l = pastLine(round({ start_extra: 1, end_extra: 1, picks: [pick(1, 0, 1, 0), pick(2, 0, 1, 0)] }), 3);
		expect(l).toMatchObject({ centre: 1, reach: 1, land: 1, ring: null, arrows: [] });
	});
	it('draws only what took effect: a lower that was spent in full', () => {
		const l = pastLine(round({ start_extra: 2, end_extra: 1, picks: [pick(1, -1, 2, 1)] }), 3);
		expect(l.arrows.map((a) => [a.from, a.to, a.lane])).toEqual([[2, 1, 'below']]);
	});
});

describe("a finished round's chain is held between 0 and CAN'T AFFORD", () => {
	it("never draws the cost past CAN'T AFFORD, however many raises were picked", () => {
		// start 2, CAN'T AFFORD 4: two +3 picks (raise 2, counteract 1 each) and one lower of 1. The two
		// raises would climb 2 -> 4 -> 6 and the lower come back to 5, a stop that can't happen.
		const r = round({
			start_extra: 2,
			end_extra: 3,
			picks: [pick(1, 3, 2, 2, 4), pick(2, 3, 2, 2, 4), pick(3, -1, 2, 1, 4)],
		});
		const l = pastLine(r, 4);
		expect(l.arrows.map((a) => [a.playerID, a.from, a.to, a.lane])).toEqual([
			[1, 2, 4, 'above'],
			[3, 4, 3, 'below'],
		]);
		expect(Math.max(...l.arrows.flatMap((a) => [a.from, a.to]))).toBe(4);
	});
	it('never draws the cost below 0', () => {
		const r = round({ start_extra: 1, end_extra: 0, picks: [pick(1, -2, 1, 1, 4), pick(2, -2, 1, 1, 4)] });
		const l = pastLine(r, 4);
		expect(Math.min(...l.arrows.flatMap((a) => [a.from, a.to]))).toBe(0);
	});
});

describe("the spender's pay line: 0 to her tokens, evenly spaced, her pips over what she'd pay", () => {
	it('runs 0 to what she holds, with one pip over the 1', () => {
		expect(payLine({ extra: 1, pool: 2 })).toMatchObject({
			kind: 'pay',
			lo: 0,
			hi: 2,
			land: 1,
			pips: [1],
			cantAfford: null,
		});
	});
	it('shows both pips when she pays all she has', () => {
		expect(payLine({ extra: 2, pool: 2 })).toMatchObject({ lo: 0, hi: 2, land: 2, pips: [1, 2], cantAfford: null });
	});
	it("runs on to CAN'T AFFORD when the cost is past what she holds (a forced abandon)", () => {
		expect(payLine({ extra: 3, pool: 2 })).toMatchObject({ lo: 0, hi: 3, land: 3, pips: [1, 2], cantAfford: 3 });
	});
	it('is a plain 0 when nothing was raised', () => {
		expect(payLine({ extra: 0, pool: 2 })).toMatchObject({ land: 0, pips: [] });
	});
});

describe('pip rows empty from the right, in one order', () => {
	it('holds counteract tokens ringed, ahead of the ones about to be spent, then the spent', () => {
		expect(ownPips(3, 0, splitMove(-2, 0, 3))).toEqual(['full', 'hold', 'hold']);
		expect(ownPips(4, 0, splitMove(4, 0, 3))).toEqual(['hold', 'going', 'going', 'going']);
		expect(ownPips(2, 1, splitMove(-2, 1, 3))).toEqual(['hold', 'going', 'spent']);
		expect(ownPips(3, 0, splitMove(0, 0, 3))).toEqual(['full', 'full', 'full']);
	});
	it("dots another player's unspent pips while a round is sealed", () => {
		expect(sealedPips(3, 0)).toEqual(['unknown', 'unknown', 'unknown']);
		expect(sealedPips(1, 2)).toEqual(['unknown', 'spent', 'spent']);
	});
	it('shows a settled row in full, the pips about to be paid hollow, the spent faint', () => {
		expect(settledPips(2, 1)).toEqual(['full', 'full', 'spent']);
		expect(settledPips(2, 1, 1)).toEqual(['full', 'going', 'spent']);
		expect(settledPips(1, 1, 5)).toEqual(['going', 'spent']);
	});
	it('counts what a player spent across the finished rounds', () => {
		const rs = [round({ start_extra: 0, end_extra: 1, picks: [pick(2, 2, 0, 2), pick(1, -1, 0, 1)] })];
		expect(spentIn(rs, 2)).toBe(2);
		expect(spentIn(rs, 1)).toBe(1);
		expect(spentIn(rs, 9)).toBe(0);
	});
});

describe("the line's sentence for a screen reader", () => {
	it('says the cost, your move and what the spender can pay', () => {
		expect(lineSentence({ extra: 1, spender: 'carol', spenderPool: 2, start: 1, parts: splitMove(-2, 1, 3) })).toBe(
			'Cost 1 extra. Your move lowers it to 0 and counteracts up to 1 raise. carol can pay up to 2.',
		);
	});
	it('names no move when nothing is set, or on a copy', () => {
		expect(lineSentence({ extra: 0, spender: 'carol', spenderPool: 2, start: 0, parts: splitMove(0, 0, 3) })).toBe(
			'Cost 0 extra. carol can pay up to 2.',
		);
		expect(lineSentence({ extra: 0, spender: 'carol', spenderPool: 2 })).toBe('Cost 0 extra. carol can pay up to 2.');
	});
});

describe('a row on the choice screen, before anything is announced', () => {
	it('is every token full and the spent ones faint, nothing going until an option is picked', () => {
		expect(announcePips(2, 1, false)).toEqual(['full', 'full', 'spent']);
		expect(announcePips(0, 2, false)).toEqual(['spent', 'spent']);
	});
	it("shows the one token announcing spends as going, the same kind a reactor's staged spend uses", () => {
		expect(announcePips(2, 1, true)).toEqual(['full', 'going', 'spent']);
		expect(announcePips(1, 0, true)).toEqual(['going']);
	});
});
