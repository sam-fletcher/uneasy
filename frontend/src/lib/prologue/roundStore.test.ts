import { describe, expect, it } from 'vitest';
import { RoundStore } from './roundStore.svelte';
import { tableTitle } from '#lib/tableTitle.js';

const at = (claims_made: number, claimant_ids: number[], round = 1) => ({ round, claimant_ids, claims_made });

/** The title the table page draws for the choosing, from the store's round. */
const titleOf = (rounds: RoundStore) =>
	tableTitle({
		phase: 'prologue',
		current_row: 0,
		plan_type: null,
		prologue_round: rounds.titleRound,
		prologue_ranking_step: null,
		ending_vote_open: false,
		shake_up_category: null,
	});

describe('RoundStore.apply', () => {
	it('takes the first state it hears', () => {
		const rounds = new RoundStore();
		expect(rounds.apply(at(3, [1, 2, 3], 2))).toBe(true);
		expect(rounds.state).toEqual(at(3, [1, 2, 3], 2));
		expect(rounds.titleRound).toBe(2);
	});

	// Two claims' events can arrive in either order: the later claim's state (more claims made)
	// must not be rolled back by the earlier one's.
	it('keeps the newer of two states, whichever arrives last', () => {
		const afterBoth = at(2, [3]);
		const afterOne = at(1, [2, 3]);

		const newerFirst = new RoundStore();
		newerFirst.apply(afterBoth);
		expect(newerFirst.apply(afterOne)).toBe(false);
		expect(newerFirst.state).toEqual(afterBoth);

		const olderFirst = new RoundStore();
		olderFirst.apply(afterOne);
		expect(olderFirst.apply(afterBoth)).toBe(true);
		expect(olderFirst.state).toEqual(afterBoth);
	});

	it('takes an equal state (the reply after its echo, a reload of the same moment)', () => {
		const rounds = new RoundStore();
		rounds.apply(at(2, [3]));
		expect(rounds.apply(at(2, [3]))).toBe(true);
		expect(rounds.state).toEqual(at(2, [3]));
	});

	it('holds a copy of the three fields, not the payload it was handed', () => {
		const rounds = new RoundStore();
		const reply = { ...at(2, [3]), tile_id: 'x', cards: [] };
		rounds.apply(reply);
		expect(rounds.state).toEqual(at(2, [3]));
	});

	// The last claim sends round 0 a beat before the ranking step changes. The screens read the 0
	// (no round is open), but the title must keep the last round or it would fall back to the
	// retired "Asset Creation" for that gap: the flash.
	describe('round 0, after the last claim', () => {
		it('moves the state to round 0 and keeps the title on the round held', () => {
			const rounds = new RoundStore();
			rounds.apply(at(8, [3], 3));
			rounds.apply(at(9, [], 0));
			expect(rounds.state).toEqual(at(9, [], 0));
			expect(rounds.titleRound).toBe(3);
			expect(titleOf(rounds)).toBe('Prologue · Round 3');
		});

		it('still tells an older event apart afterwards', () => {
			const rounds = new RoundStore();
			rounds.apply(at(8, [3], 3));
			rounds.apply(at(9, [], 0));
			expect(rounds.apply(at(8, [3], 3))).toBe(false);
			expect(rounds.state.claims_made).toBe(9);
		});

		it('has no round to keep when none was ever held', () => {
			const rounds = new RoundStore();
			rounds.apply(at(9, [], 0));
			expect(rounds.titleRound).toBe(0);
		});
	});

	// Stale event after a newer reply: the claimer's own reply says round 2 is open with two to
	// go; an echo of an earlier claim (round 1, three to go) lands after it and changes nothing.
	it('ignores a stale event that arrives after a newer reply', () => {
		const rounds = new RoundStore();
		rounds.apply(at(3, [2, 3], 2));
		rounds.apply(at(2, [1, 2, 3], 1));
		expect(rounds.state).toEqual(at(3, [2, 3], 2));
		expect(titleOf(rounds)).toBe('Prologue · Round 2');
	});

	// The claimer's own reply must move the title without waiting for the socket's echo (which a
	// dropped socket never delivers): the last claim of round 1 opens round 2.
	it("moves the title on the claimer's own reply, and the echo after it changes nothing", () => {
		const rounds = new RoundStore();
		rounds.apply(at(2, [3], 1));
		expect(titleOf(rounds)).toBe('Prologue · Round 1');
		const reply = at(3, [1, 2, 3], 2);
		rounds.apply(reply);
		expect(titleOf(rounds)).toBe('Prologue · Round 2');
		rounds.apply(reply);
		expect(titleOf(rounds)).toBe('Prologue · Round 2');
		expect(rounds.state).toEqual(reply);
	});

	// Two claims in the same tick: their events and the first claimer's reply reach the client in
	// any order, and every order settles on the later claim's state.
	it('settles on the later of two claims in every order of arrival', () => {
		const first = at(4, [2, 3], 2);
		const second = at(5, [3], 2);
		const reply = first; // the first claimer's HTTP reply
		const orders = [
			[first, second, reply],
			[second, first, reply],
			[second, reply, first],
			[reply, second, first],
			[first, reply, second],
			[reply, first, second],
		];
		for (const order of orders) {
			const rounds = new RoundStore();
			for (const s of order) rounds.apply(s);
			expect(rounds.state).toEqual(second);
		}
	});
});

describe('RoundStore.seed and snapshot', () => {
	it('is empty until something is heard, and snapshots as null', () => {
		const rounds = new RoundStore();
		expect(rounds.state).toEqual(at(0, [], 0));
		expect(rounds.titleRound).toBe(0);
		expect(rounds.snapshot()).toBeNull();
	});

	// The page's cache restores the title it had, so a cached paint does not flash "Asset Creation",
	// and the state exactly as the server sent it: the screens must not be handed a round the server
	// no longer calls open (round 0 once the last claim is in).
	it('restores the title round and the server state, each to its own place', () => {
		const rounds = new RoundStore();
		rounds.apply(at(8, [3], 3));
		rounds.apply(at(9, [], 0));
		const cached = rounds.snapshot();
		expect(cached).toEqual({ state: at(9, [], 0), titleRound: 3 });

		const restored = new RoundStore();
		restored.restore(cached);
		expect(titleOf(restored)).toBe('Prologue · Round 3');
		expect(restored.state).toEqual(at(9, [], 0));
		expect(restored.state.round).toBe(0);
		// and it is a replacement, not a merge: a null forgets everything
		restored.restore(null);
		expect(restored.snapshot()).toBeNull();
		expect(restored.titleRound).toBe(0);
	});

	it('a restored state still tells an older event apart', () => {
		const rounds = new RoundStore();
		rounds.apply(at(9, [], 0));
		const restored = new RoundStore();
		restored.restore(rounds.snapshot());
		expect(restored.apply(at(8, [3], 3))).toBe(false);
	});

	it('does not share its state with the snapshot it handed out', () => {
		const rounds = new RoundStore();
		rounds.apply(at(2, [1], 1));
		const cached = rounds.snapshot()!;
		cached.state.round = 9;
		expect(rounds.state.round).toBe(1);
	});
});
