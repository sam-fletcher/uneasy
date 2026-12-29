import { describe, it, expect } from 'vitest';
import type { Asset, DuelBout, DuelStake } from '#lib/api/index.js';
import {
	boutsSummary,
	computeAccumulated,
	countWord,
	playedRows,
	scoreWords,
	setAsideDice,
	stakeLabel,
	withHeldDice,
} from './shared';

const PREP = 1;
const TARG = 2;

function bout(overrides: Partial<DuelBout> = {}): DuelBout {
	return {
		id: 1,
		plan_id: 1,
		bout_number: 1,
		declarer_id: PREP,
		declarer_stake_id: 10,
		responder_id: TARG,
		responder_stake_id: 20,
		declaration: 'high',
		declarer_die: null,
		responder_die: null,
		winner_id: null,
		is_match: false,
		created_at: '2026-01-01T00:00:00Z',
		resolved_at: null,
		...overrides,
	};
}

function stake(overrides: Partial<DuelStake> = {}): DuelStake {
	return {
		id: 10,
		plan_id: 1,
		player_id: PREP,
		asset_id: 100,
		is_resolved: false,
		is_winner: null,
		hidden_die: null,
		...overrides,
	};
}

function asset(id: number, name: string): Asset {
	return {
		id,
		game_id: 1,
		owner_id: 1,
		creator_id: 1,
		asset_type: 'peer',
		name,
		is_main_character: false,
		is_leveraged: false,
		is_destroyed: false,
		created_at: '2026-01-01T00:00:00Z',
		destroyed_at: null,
		linked_card_suit: null,
		linked_card_value: null,
		marginalia: [],
		secret_count: 0,
	};
}

describe('computeAccumulated', () => {
	it('returns empty pools when preparerID is null', () => {
		expect(computeAccumulated([bout()], null)).toEqual({ prep: [], targ: [], pending: [] });
	});

	it('skips bouts with unresolved dice', () => {
		expect(computeAccumulated([bout({ declarer_die: 5 })], PREP)).toEqual({
			prep: [],
			targ: [],
			pending: [],
		});
	});

	it('awards both dice to the winning side on a non-tie bout', () => {
		const b = bout({ declarer_die: 6, responder_die: 2, winner_id: PREP });
		expect(computeAccumulated([b], PREP)).toEqual({ prep: [6, 2], targ: [], pending: [] });
	});

	it('routes dice to the target when the target wins', () => {
		const b = bout({ declarer_die: 1, responder_die: 5, winner_id: TARG });
		expect(computeAccumulated([b], PREP)).toEqual({ prep: [], targ: [1, 5], pending: [] });
	});

	// The carryover rule is subtle and shared with the backend
	// (pduelCreateFinalRoll): tied dice are NOT discarded — they pile into
	// `pending` and are awarded to the winner of the next non-tie bout.
	it('carries tied dice into the next non-tie bout winner', () => {
		const tie = bout({ id: 1, bout_number: 1, declarer_die: 3, responder_die: 3, is_match: true });
		const win = bout({ id: 2, bout_number: 2, declarer_die: 6, responder_die: 1, winner_id: PREP });
		expect(computeAccumulated([tie, win], PREP)).toEqual({
			prep: [6, 1, 3, 3],
			targ: [],
			pending: [],
		});
	});

	it('leaves trailing tied dice in pending when no later non-tie bout exists', () => {
		const win = bout({ id: 1, bout_number: 1, declarer_die: 5, responder_die: 2, winner_id: TARG });
		const tie = bout({ id: 2, bout_number: 2, declarer_die: 4, responder_die: 4, is_match: true });
		expect(computeAccumulated([win, tie], PREP)).toEqual({
			prep: [],
			targ: [5, 2],
			pending: [4, 4],
		});
	});

	it('does not clear pending on a non-tie bout that has no winner_id', () => {
		const tie = bout({ id: 1, bout_number: 1, declarer_die: 2, responder_die: 2, is_match: true });
		const noWinner = bout({ id: 2, bout_number: 2, declarer_die: 6, responder_die: 1, winner_id: null });
		const win = bout({ id: 3, bout_number: 3, declarer_die: 5, responder_die: 1, winner_id: PREP });
		expect(computeAccumulated([tie, noWinner, win], PREP)).toEqual({
			prep: [5, 1, 2, 2],
			targ: [],
			pending: [],
		});
	});
});

describe('setAsideDice', () => {
	// The tray shows whose each tied die is, so the owner travels with it: the
	// declarer's die and the responder's die of every tied bout.
	it('names the owner of each tied die', () => {
		const tie = bout({ declarer_id: PREP, responder_id: TARG, declarer_die: 4, responder_die: 4, is_match: true });
		expect(setAsideDice([tie], PREP)).toEqual([
			{ die: 4, ownerID: PREP },
			{ die: 4, ownerID: TARG },
		]);
	});

	it('follows who declared each tied bout', () => {
		const first = bout({
			id: 1,
			declarer_id: PREP,
			responder_id: TARG,
			declarer_die: 2,
			responder_die: 2,
			is_match: true,
		});
		const second = bout({
			id: 2,
			bout_number: 2,
			declarer_id: TARG,
			responder_id: PREP,
			declarer_die: 5,
			responder_die: 5,
			is_match: true,
		});
		expect(setAsideDice([first, second], PREP).map((d) => d.ownerID)).toEqual([PREP, TARG, TARG, PREP]);
	});

	it('empties once a non-tie bout has a winner, as computeAccumulated does', () => {
		const tie = bout({ id: 1, declarer_die: 3, responder_die: 3, is_match: true });
		const win = bout({ id: 2, bout_number: 2, declarer_die: 6, responder_die: 1, winner_id: PREP });
		expect(setAsideDice([tie, win], PREP)).toEqual([]);
		expect(setAsideDice([tie], PREP).map((d) => d.die)).toEqual(computeAccumulated([tie], PREP).pending);
	});

	it('is empty when preparerID is null', () => {
		expect(setAsideDice([bout({ declarer_die: 3, responder_die: 3, is_match: true })], null)).toEqual([]);
	});
});

describe('stakeLabel', () => {
	const assets = [asset(100, 'Crown')];

	it('shows "hidden" for an unresolved stake the viewer cannot see', () => {
		expect(stakeLabel(stake({ asset_id: 100, hidden_die: null }), assets, [])).toBe('Crown — hidden');
	});

	it('shows the hidden die value for the stake owner', () => {
		expect(stakeLabel(stake({ asset_id: 100, hidden_die: 4 }), assets, [])).toBe('Crown — hidden d4');
	});

	it('shows the rolled die when resolved as declarer', () => {
		const s = stake({ id: 10, asset_id: 100, is_resolved: true });
		const b = bout({ declarer_stake_id: 10, declarer_die: 6, is_match: false });
		expect(stakeLabel(s, assets, [b])).toBe('Crown — 6');
	});

	it('marks a matched (set-aside) stake', () => {
		const s = stake({ id: 20, asset_id: 100, is_resolved: true });
		const b = bout({ responder_stake_id: 20, responder_die: 3, is_match: true });
		expect(stakeLabel(s, assets, [b])).toBe('Crown — 3 (set aside)');
	});

	it('falls back to "resolved" when no bout references the stake', () => {
		const s = stake({ id: 99, asset_id: 100, is_resolved: true });
		expect(stakeLabel(s, assets, [])).toBe('Crown — resolved');
	});
});

// ── The bouts screen ────────────────────────────────────────────────────────

describe('playedRows', () => {
	const done = (o: Partial<DuelBout>) => bout({ responder_stake_id: 20, resolved_at: '2026-01-01T00:00:01Z', ...o });

	it("marks the winner's die won, the loser's lost, and says which die opened", () => {
		const b = done({ declarer_die: 6, responder_die: 2, winner_id: PREP, declaration: 'high' });
		expect(playedRows([b], PREP)).toEqual([
			{
				boutNumber: 1,
				prep: { stakeID: 10, die: 6, status: 'won', opened: 'high' },
				targ: { stakeID: 20, die: 2, status: 'lost', opened: null },
			},
		]);
	});

	it('puts the preparer on the left even when the opponent declared', () => {
		const b = done({
			declarer_id: TARG,
			declarer_stake_id: 20,
			responder_id: PREP,
			responder_stake_id: 10,
			declarer_die: 1,
			responder_die: 4,
			declaration: 'low',
			winner_id: TARG,
		});
		const [row] = playedRows([b], PREP);
		expect(row.prep).toEqual({ stakeID: 10, die: 4, status: 'lost', opened: null });
		expect(row.targ).toEqual({ stakeID: 20, die: 1, status: 'won', opened: 'low' });
	});

	it('marks both dice of a tie tied, and keeps them tied once a later bout claims them', () => {
		const tie = done({ id: 1, declarer_die: 5, responder_die: 5, is_match: true });
		const win = done({
			id: 2,
			bout_number: 2,
			declarer_stake_id: 11,
			responder_stake_id: 21,
			declarer_die: 6,
			responder_die: 1,
			winner_id: PREP,
		});
		const rows = playedRows([tie, win], PREP);
		expect(rows.map((r) => [r.prep.status, r.targ.status])).toEqual([
			['tied', 'tied'],
			['won', 'lost'],
		]);
		// ...while the score counts the claimed dice for the winner.
		expect(computeAccumulated([tie, win], PREP).prep).toHaveLength(4);
	});

	it('leaves out a bout still being answered, or one with no result', () => {
		const open = bout({ declarer_die: null, responder_stake_id: null });
		const noResult = done({ declarer_die: 3, responder_die: 2, winner_id: null });
		expect(playedRows([open, noResult], PREP)).toEqual([]);
	});
});

describe('scoreWords and countWord', () => {
	it('says the score in words', () => {
		expect(scoreWords(0)).toBe('no dice won');
		expect(scoreWords(1)).toBe('1 die won');
		expect(scoreWords(4)).toBe('4 dice won');
	});
	it("counts the dice that were claimed, not only the bout's own two", () => {
		const tie = bout({ id: 1, declarer_die: 3, responder_die: 3, is_match: true, winner_id: null });
		const win = bout({ id: 2, bout_number: 2, declarer_die: 6, responder_die: 1, winner_id: TARG });
		const { prep, targ } = computeAccumulated([tie, win], PREP);
		expect([scoreWords(prep.length), scoreWords(targ.length)]).toEqual(['no dice won', '4 dice won']);
	});
	it('spells a small count out', () => {
		expect([2, 4, 11].map(countWord)).toEqual(['two', 'four', '11']);
	});
});

describe('boutsSummary', () => {
	it("gives each side's dice and the dice lost on a tie", () => {
		const win = bout({ id: 1, declarer_die: 6, responder_die: 2, winner_id: PREP });
		const win2 = bout({ id: 2, bout_number: 2, declarer_die: 1, responder_die: 5, winner_id: TARG });
		const tie = bout({ id: 3, bout_number: 3, declarer_die: 4, responder_die: 4, is_match: true });
		expect(boutsSummary([win, win2, tie], PREP)).toEqual({
			prep: 'won 2 dice',
			targ: 'won 2',
			lost: '2 lost on a tie',
		});
	});
	it('leaves the tie clause out when nothing was lost, and words an empty side', () => {
		const win = bout({ declarer_die: 6, responder_die: 2, winner_id: PREP });
		expect(boutsSummary([win], PREP)).toEqual({ prep: 'won 2 dice', targ: 'won no dice', lost: null });
	});
	it('words a duel where nothing was played yet', () => {
		expect(boutsSummary([], PREP)).toEqual({ prep: 'won no dice', targ: 'won no dice', lost: null });
	});
});

describe('withHeldDice', () => {
	const state = (stakes: Partial<DuelStake>[], bouts: Partial<DuelBout>[]) =>
		({ plan_id: 1, stakes, bouts }) as unknown as Parameters<typeof withHeldDice>[0];
	const stakeDice = (s: ReturnType<typeof withHeldDice>) => s.stakes.map((x) => x.hidden_die);
	const boutDice = (s: ReturnType<typeof withHeldDice>) => s.bouts.map((x) => [x.declarer_die, x.responder_die]);

	it('keeps a die the viewer was shown, by id, and takes a revealed one from the message', () => {
		const held = state(
			[
				{ id: 1, hidden_die: 4 },
				{ id: 2, hidden_die: null },
			],
			[{ id: 7, declarer_die: 4, responder_die: null }],
		);
		const carried = state(
			[
				{ id: 2, hidden_die: null },
				{ id: 1, hidden_die: null },
				{ id: 3, hidden_die: 6 },
			],
			[
				{ id: 7, declarer_die: null, responder_die: null },
				{ id: 8, declarer_die: 6, responder_die: 2 },
			],
		);
		const drawn = withHeldDice(carried, held);
		expect(stakeDice(drawn)).toEqual([null, 4, 6]);
		expect(boutDice(drawn)).toEqual([
			[4, null],
			[6, 2],
		]);
	});

	it('keeps the stakes it holds under a setup message, which carries none', () => {
		expect(stakeDice(withHeldDice(state([], []), state([{ id: 1, hidden_die: 4 }], [])))).toEqual([4]);
	});

	it('draws the message alone before any read has answered', () => {
		expect(stakeDice(withHeldDice(state([{ id: 1, hidden_die: null }], []), null))).toEqual([null]);
	});
});
