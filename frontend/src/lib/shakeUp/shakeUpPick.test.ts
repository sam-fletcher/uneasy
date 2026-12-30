import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { refresher } from '#lib/sync/refresher.js';
import { afterFailedRead, isHeld, showsTap, withMyPick, type AcceptedPick, type OpenSpend } from './shakeUpPick';
import type { ShakeUpPickView } from '#lib/api/index.js';

// Three reactors to carol's spend: bob (2, the viewer), dan (3) and erin (4).
const CAROL = 1;
const BOB = 2;
const DAN = 3;
const ERIN = 4;

const pickOf = (player_id: number, move: number): ShakeUpPickView => ({
	player_id,
	move,
	raise: Math.max(move, 0),
	lower: Math.max(-move, 0),
	counter: 0,
	counter_against: '',
	spent: null,
	kept: 0,
});

/** The open spend as a read brings it: `picked` have picked in this round, `mine` is bob's own move. */
function open(o: { round?: number; picked?: number[]; mine?: number | null; closed?: boolean } = {}): OpenSpend {
	const picked = o.picked ?? [];
	return Object.freeze({
		spend: { id: 7, player_id: CAROL } as OpenSpend['spend'],
		title_name: null,
		round: o.round ?? 1,
		round_open: !o.closed,
		extra: 0,
		cant_afford: 4,
		rounds: [],
		picked_ids: Object.freeze(picked) as number[],
		my_pick: o.mine == null ? null : pickOf(BOB, o.mine),
		pending_reactor_ids: Object.freeze([BOB, DAN, ERIN].filter((id) => !picked.includes(id))) as number[],
		commit_ready: !!o.closed,
	});
}

const tap = { spendID: 7, round: 1, viewerID: BOB };
const picked = (move: number, resolved = false): AcceptedPick => ({ ...tap, pick: pickOf(BOB, move), resolved });
const takenBack: AcceptedPick = { ...tap, pick: null };

describe('withMyPick', () => {
	it('writes my pick, and only my place among the picked and the owed', () => {
		const next = withMyPick(open({ picked: [DAN] }), picked(1))!;
		expect(next.my_pick?.move).toBe(1);
		expect(next.picked_ids).toEqual([DAN, BOB]);
		expect(next.pending_reactor_ids).toEqual([ERIN]);
	});

	it('takes it off again', () => {
		const next = withMyPick(open({ picked: [DAN, BOB], mine: 1 }), takenBack)!;
		expect(next.my_pick).toBeNull();
		expect(next.picked_ids).toEqual([DAN]);
		expect(next.pending_reactor_ids).toEqual([ERIN, BOB]);
	});

	it('leaves an owed list that names only me as it is: it is out of date, and never empty', () => {
		// dan took his pick back and the read of that has not landed: the list still has him as picked.
		const next = withMyPick(open({ picked: [DAN, ERIN] }), picked(1))!;
		expect(next.my_pick?.move).toBe(1);
		expect(next.pending_reactor_ids).toEqual([BOB]);
	});

	it.each([
		['the next round', open({ round: 2 })],
		['a closed window', open({ closed: true })],
		['another spend', { ...open(), spend: { id: 8 } as OpenSpend['spend'] }],
		['no spend', null],
	])('leaves %s alone, and holds nothing over it', (_, state) => {
		expect(withMyPick(state, picked(1))).toBe(state);
		expect(isHeld(state, picked(1))).toBe(false);
	});
});

describe('the screen’s reads around an accepted tap', () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	/** The view's own wiring: the answer is held and a read sent; a read that lands drops the hold, and
	 *  one that fails draws the answer. Each read is answered by hand. */
	function screen(first: OpenSpend) {
		let shown: OpenSpend | null = first;
		let held: AcceptedPick | null = null;
		const out: { answer: (v: OpenSpend) => void; fail: () => void }[] = [];
		const reads = refresher(
			() => new Promise<OpenSpend>((answer, reject) => out.push({ answer, fail: () => reject(new Error('lost')) })),
			(v) => {
				shown = v;
				held = null;
			},
			() => {
				({ open: shown, held } = afterFailedRead(shown, held));
			},
		);
		const settle = () => vi.advanceTimersByTimeAsync(0);
		return {
			out,
			settle,
			shown: () => shown!,
			holding: () => isHeld(shown, held),
			/** An event's or a resync's read. */
			event: () => void reads.refresh(),
			accept(a: AcceptedPick) {
				held = a;
				void reads.refresh();
			},
		};
	}

	it('nothing is drawn from the answer while the read is out, and the read replaces the hold', async () => {
		const s = screen(open());
		s.accept(picked(1));
		expect(s.holding()).toBe(true);
		expect(s.shown().my_pick).toBeNull();
		s.out[0].answer(open({ picked: [BOB], mine: 1 }));
		await s.settle();
		expect(s.holding()).toBe(false);
		expect(s.shown().my_pick?.move).toBe(1);
	});

	it.each([
		['a pick', open(), picked(1), 1],
		['a take-back', open({ picked: [BOB], mine: 1 }), takenBack, undefined],
	])('a failed read draws %s and lets go, and the retry replaces it', async (_, first, answer, move) => {
		const s = screen(first);
		s.accept(answer);
		s.out[0].fail();
		await s.settle();
		expect(s.holding()).toBe(false);
		expect(s.shown().my_pick?.move).toBe(move);
		await vi.advanceTimersByTimeAsync(3000);
		s.out[1].answer(open({ round: 2 }));
		await s.settle();
		expect(s.shown().round).toBe(2);
	});

	it('a pick that resolved its round stays held through failed reads, until one lands', async () => {
		const s = screen(open({ picked: [DAN, ERIN] }));
		s.accept(picked(1, true));
		s.out[0].fail();
		await s.settle();
		await vi.advanceTimersByTimeAsync(3000);
		s.out[1].fail();
		await s.settle();
		expect(s.holding()).toBe(true);
		expect(s.shown().my_pick).toBeNull();
		s.event();
		s.out[2].answer(open({ round: 2 }));
		await s.settle();
		expect(s.holding()).toBe(false);
		expect(s.shown().round).toBe(2);
	});

	it.each([
		['a pick', open(), picked(1), open()],
		['a take-back', open({ picked: [BOB], mine: 1 }), takenBack, open({ picked: [BOB], mine: 1 })],
	])('a read sent before %s was accepted lands after it and is dropped', async (_, first, answer, stale) => {
		const s = screen(first);
		s.event();
		s.accept(answer);
		s.out[0].answer(stale);
		await s.settle();
		expect(s.holding()).toBe(true);
		expect(s.shown()).toBe(first);
	});

	it('the next round, read before the answer, is not held or written over', async () => {
		const s = screen(open({ picked: [DAN, ERIN] }));
		s.event();
		s.out[0].answer(open({ round: 2 }));
		await s.settle();
		s.accept(picked(1, true));
		expect(s.holding()).toBe(false);
		s.out[1].fail();
		await s.settle();
		expect(s.shown()).toMatchObject({ round: 2, my_pick: null });
	});
});

describe('showsTap', () => {
	const pickTap = { ...tap, move: 1 };
	const undoTap = { ...tap, move: null };
	const revealed = (move: number) => ({
		...open({ round: 2 }),
		rounds: [{ round: 1, start_extra: 0, end_extra: 1, picks: [pickOf(DAN, 1), pickOf(BOB, move)] }],
	});

	it.each([
		['my pick with the move I sent', open({ picked: [BOB], mine: 1 }), true],
		['my pick with another move', open({ picked: [BOB], mine: 2 }), false],
		['no pick', open(), false],
		['the resolved round with my move in it', revealed(1), true],
		['the resolved round with another move of mine', revealed(0), false],
		['another spend', { ...open({ mine: 1 }), spend: { id: 8 } as OpenSpend['spend'] }, false],
		['no spend', null, false],
	])('a pick shows in %s: %s', (_, state, shows) => {
		expect(showsTap(state, pickTap)).toBe(shows);
	});

	it.each([
		['the open round without a pick', open(), true],
		['the open round still holding it', open({ picked: [BOB], mine: 1 }), false],
		['a closed window', open({ closed: true }), false],
		['a later round', open({ round: 2 }), false],
	])('a take-back shows in %s: %s', (_, state, shows) => {
		expect(showsTap(state, undoTap)).toBe(shows);
	});
});
