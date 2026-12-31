import { describe, expect, it } from 'vitest';
import { demandPreview, diceNotYetLanded, planDifficulty, pushWords, rankStop, type DifficultyEnv } from './difficulty';

// One table can't say whether the client's reading of a difficulty matches the
// server's (game/difficulty.go, game/demands.go), so each formula is pinned here
// from the book's wording: the three "your rank" plans, the plans that read the other
// player's standing (6 minus rank), Chronicle's higher-of-two, Make Introductions' 2 + peers,
// Spread Rumors' two branches, and Make Demands' target-plus-gap. Once a roll exists for the
// plan, the roll's own value is the one shown, so the client can only be wrong before it.
//
// What is pinned is the STRUCTURE the piece draws (which player's rank, on which track, which
// end it fills from, the stop, and what pushes the value off it), never the words: the words
// under a bracket are `pushWords`, pinned at the end.

const ADA = 1;
const BEA = 2;
const CYR = 3;

// The words under a bracket name players as slots ({p1}), drawn in their colours by <SlotText>.
const slot = (id: number) => `{p${id}}`;

type Cat = 'power' | 'esteem' | 'knowledge';
function ranks(entries: [Cat, number, number][]) {
	return entries.map(([category, player_id, rank], i) => ({
		id: i + 1,
		game_id: 1,
		category,
		player_id,
		rank,
	})) as never;
}

function plan(over: Record<string, unknown> = {}) {
	return {
		id: 10,
		plan_type: 'seek_answers',
		status: 'resolving',
		preparer_id: ADA,
		target_player_id: null,
		target_asset_id: null,
		targeted_plan_id: null,
		resolution_data: null,
		...over,
	} as never;
}

function env(over: Partial<DifficultyEnv> = {}): DifficultyEnv {
	return { plans: [], assets: [], rankings: [], activeRoll: null, ...over };
}

describe("planDifficulty: the plans whose difficulty is the preparer's rank (filled from the easy end)", () => {
	const cases = [
		['seek_answers', 'knowledge', 2],
		['spread_propaganda', 'esteem', 3],
		['propose_decree', 'power', 4],
	] as const;

	for (const [type, category, rank] of cases) {
		it(`${type} is the preparer's ${category} rank, from the easy end`, () => {
			const v = planDifficulty(plan({ plan_type: type }), env({ rankings: ranks([[category, ADA, rank]]) }));
			expect(v).toEqual({
				value: rank,
				base: rank,
				pushes: [],
				rank: { playerID: ADA, category, rank, from: 'easy' },
			});
		});
	}

	it('is nothing at all when the rank is not known', () => {
		expect(planDifficulty(plan(), env())).toBeNull();
	});
});

describe('planDifficulty: the plans whose difficulty is 6 minus a rank (filled from the hard end)', () => {
	it("Exchange Courtiers reads the TARGET player's power, not the preparer's", () => {
		const p = plan({ plan_type: 'exchange_courtiers', target_player_id: BEA });
		const v = planDifficulty(
			p,
			env({
				rankings: ranks([
					['power', BEA, 2],
					['power', ADA, 5],
				]),
			}),
		);
		expect(v).toEqual({
			value: 4,
			base: 4,
			pushes: [],
			rank: { playerID: BEA, category: 'power', rank: 2, from: 'hard' },
		});
		expect(planDifficulty(p, env({ rankings: ranks([['power', BEA, 5]]) }))?.value).toBe(1);
	});

	it("Propose Duel reads the challenged player's esteem", () => {
		const p = plan({ plan_type: 'propose_duel', target_player_id: CYR });
		expect(planDifficulty(p, env({ rankings: ranks([['esteem', CYR, 1]]) }))).toMatchObject({
			value: 5,
			base: 5,
			rank: { playerID: CYR, category: 'esteem', rank: 1, from: 'hard' },
		});
	});

	it("Host Festivity reads the HOST's own esteem (the preparer)", () => {
		const p = plan({ plan_type: 'host_festivity' });
		expect(planDifficulty(p, env({ rankings: ranks([['esteem', ADA, 4]]) }))).toMatchObject({
			value: 2,
			rank: { playerID: ADA, category: 'esteem', rank: 4, from: 'hard' },
		});
	});

	it('the chip stops at the rank from the easy end and at 6 minus it from the hard end', () => {
		expect(rankStop({ rank: 2, from: 'easy' })).toBe(2);
		expect(rankStop({ rank: 2, from: 'hard' })).toBe(4);
		expect(rankStop({ rank: 1, from: 'hard' })).toBe(5);
	});
});

describe('planDifficulty: Spread Rumors, in its two directions', () => {
	const mc = { id: 50, owner_id: BEA, is_main_character: true };
	const other = { id: 51, owner_id: BEA, is_main_character: false };
	const rk = ranks([
		['esteem', ADA, 3],
		['esteem', BEA, 2],
	]);

	it("a main character is its OWNER's esteem, from the hard end", () => {
		const v = planDifficulty(
			plan({ plan_type: 'spread_rumors', target_asset_id: 50 }),
			env({ assets: [mc] as never, rankings: rk }),
		);
		expect(v).toMatchObject({ value: 4, base: 4, rank: { playerID: BEA, category: 'esteem', rank: 2, from: 'hard' } });
	});

	it("any other asset is the PREPARER's esteem rank, from the easy end, whoever owns it", () => {
		const v = planDifficulty(
			plan({ plan_type: 'spread_rumors', target_asset_id: 51 }),
			env({ assets: [other] as never, rankings: rk }),
		);
		expect(v).toMatchObject({ value: 3, base: 3, rank: { playerID: ADA, category: 'esteem', rank: 3, from: 'easy' } });
	});

	it('is nothing until the target asset is known', () => {
		expect(planDifficulty(plan({ plan_type: 'spread_rumors', target_asset_id: 99 }), env({ rankings: rk }))).toBeNull();
	});
});

describe('planDifficulty: Chronicle Histories, the higher of rank and artifacts invoked (not their sum)', () => {
	const p = plan({ plan_type: 'chronicle_histories' });
	const rk = ranks([['knowledge', ADA, 3]]);
	const knowledge3 = { playerID: ADA, category: 'knowledge', rank: 3, from: 'easy' };

	it('has no bracket while the artifacts invoked do not pass the rank', () => {
		for (const invokedCount of [0, 3]) {
			expect(planDifficulty(p, env({ rankings: rk }), { invokedCount })).toEqual({
				value: 3,
				base: 3,
				pushes: [],
				rank: knowledge3,
			});
		}
	});

	it('pushes by the EXCESS once more artifacts than the rank are invoked, not by the count', () => {
		const v = planDifficulty(p, env({ rankings: rk }), { invokedCount: 5 });
		expect(v).toMatchObject({ value: 5, base: 3, rank: knowledge3 });
		expect(v?.pushes).toEqual([{ change: 2, cause: { kind: 'artifacts' } }]);
	});

	it('never goes above 6, and the push is what the difficulty actually moved by', () => {
		const v = planDifficulty(p, env({ rankings: rk }), { invokedCount: 9 });
		expect(v?.value).toBe(6);
		expect(v?.pushes).toEqual([{ change: 3, cause: { kind: 'artifacts' } }]);
	});

	it('reads the artifacts already invoked from the plan when nothing is being chosen', () => {
		const done = plan({
			plan_type: 'chronicle_histories',
			resolution_data: JSON.stringify({ chronicle_histories: { invoked_artifact_ids: [1, 2, 3, 4] } }),
		});
		const v = planDifficulty(done, env({ rankings: rk }));
		expect(v).toMatchObject({ value: 4, base: 3 });
		expect(v?.pushes).toEqual([{ change: 1, cause: { kind: 'artifacts' } }]);
	});
});

describe('planDifficulty: Make Introductions, 2 plus one per peer (no rank sets it)', () => {
	const mi = (peers: number | undefined) =>
		plan({
			plan_type: 'make_introductions',
			resolution_data: peers === undefined ? null : JSON.stringify({ make_introductions: { peer_count: peers } }),
		});

	it('has no rank, its base is 2 and the peers are the push', () => {
		const v = planDifficulty(mi(2), env());
		expect(v).toEqual({ value: 4, base: 2, rank: null, pushes: [{ change: 2, cause: { kind: 'peers' } }] });
		expect(planDifficulty(mi(4), env())).toMatchObject({ value: 6, base: 2 });
	});

	it('counts a plan with no peers recorded as one, as the server does', () => {
		expect(planDifficulty(mi(0), env())?.value).toBe(3);
		expect(planDifficulty(mi(undefined), env())?.value).toBe(3);
	});

	it('caps the push at what 6 allows', () => {
		expect(planDifficulty(mi(9), env())?.pushes).toEqual([{ change: 4, cause: { kind: 'peers' } }]);
	});
});

describe("planDifficulty: Make Demands, the target plan's own piece plus the power gap", () => {
	const target = (over: Record<string, unknown> = {}) =>
		plan({ id: 20, preparer_id: BEA, plan_type: 'seek_answers', ...over });
	const demand = plan({ id: 21, preparer_id: ADA, plan_type: 'make_demands', targeted_plan_id: 20 });
	const gap = (outranker: number, outranked: number) => ({ kind: 'gap', outranker, outranked });

	it("keeps the target plan's own rank as the base and pushes by the gap when its player outranks the demander", () => {
		// seek answers by bea (knowledge 2) -> 2; bea power 1, ada power 4 -> gap 3.
		const v = planDifficulty(
			demand,
			env({
				plans: [target(), demand],
				rankings: ranks([
					['knowledge', BEA, 2],
					['power', BEA, 1],
					['power', ADA, 4],
				]),
			}),
		);
		expect(v).toEqual({
			value: 5,
			base: 2,
			rank: { playerID: BEA, category: 'knowledge', rank: 2, from: 'easy' },
			pushes: [{ change: 3, cause: gap(BEA, ADA) }],
		});
	});

	it('has no push when the target player does not outrank the demander', () => {
		const v = planDifficulty(
			demand,
			env({
				plans: [target(), demand],
				rankings: ranks([
					['knowledge', BEA, 2],
					['power', BEA, 4],
					['power', ADA, 1],
				]),
			}),
		);
		expect(v).toMatchObject({ value: 2, base: 2, pushes: [] });
	});

	it("takes the direction from the target plan: a duel is the challenged player's esteem from the hard end", () => {
		const duel = target({ plan_type: 'propose_duel', target_player_id: CYR });
		const v = planDifficulty(
			demand,
			env({
				plans: [duel, demand],
				rankings: ranks([
					['esteem', CYR, 3],
					['power', BEA, 1],
					['power', ADA, 2],
				]),
			}),
		);
		expect(v).toMatchObject({
			value: 4,
			base: 3,
			rank: { playerID: CYR, category: 'esteem', rank: 3, from: 'hard' },
		});
		expect(v?.pushes).toEqual([{ change: 1, cause: gap(BEA, ADA) }]);
	});

	it('is capped at 6, and the gap shows only what it moved', () => {
		// A duel on a rank-1 esteem target is 5, and a rank-5 demander against a
		// rank-1 preparer adds 4: 9 on paper, 6 in play.
		const duel = target({ plan_type: 'propose_duel', target_player_id: CYR });
		const v = planDifficulty(
			demand,
			env({
				plans: [duel, demand],
				rankings: ranks([
					['esteem', CYR, 1],
					['power', BEA, 1],
					['power', ADA, 5],
				]),
			}),
		);
		expect(v).toMatchObject({ value: 6, base: 5 });
		expect(v?.pushes).toEqual([{ change: 1, cause: gap(BEA, ADA) }]);
	});

	it("carries the target plan's own push too: a demand on a Chronicle with artifacts invoked", () => {
		const chronicle = target({
			plan_type: 'chronicle_histories',
			resolution_data: JSON.stringify({ chronicle_histories: { invoked_artifact_ids: [1, 2, 3] } }),
		});
		const v = planDifficulty(
			demand,
			env({
				plans: [chronicle, demand],
				rankings: ranks([
					['knowledge', BEA, 1],
					['power', BEA, 1],
					['power', ADA, 2],
				]),
			}),
		);
		expect(v).toMatchObject({ value: 4, base: 1 });
		expect(v?.pushes).toEqual([
			{ change: 2, cause: { kind: 'artifacts' } },
			{ change: 1, cause: gap(BEA, ADA) },
		]);
	});

	it('against a Clandestinely Liaise there is no rank and no base: only the gap counts, never below 1', () => {
		const liaise = target({ plan_type: 'clandestinely_liaise' });
		const none = planDifficulty(
			demand,
			env({
				plans: [liaise, demand],
				rankings: ranks([
					['power', BEA, 4],
					['power', ADA, 1],
				]),
			}),
		);
		expect(none).toEqual({ value: 1, base: 1, rank: null, pushes: [] });
		const withGap = planDifficulty(
			demand,
			env({
				plans: [liaise, demand],
				rankings: ranks([
					['power', BEA, 1],
					['power', ADA, 3],
				]),
			}),
		);
		expect(withGap).toEqual({ value: 2, base: 0, rank: null, pushes: [{ change: 2, cause: gap(BEA, ADA) }] });
	});

	it("shows the roll's own value once the demand has rolled, and drops the rank when it disagrees with the formula", () => {
		const roll = { id: 3, plan_id: 21, difficulty: 6, adjusted_difficulty: null } as never;
		const v = planDifficulty(
			demand,
			env({
				plans: [target(), demand],
				rankings: ranks([
					['knowledge', BEA, 2],
					['power', BEA, 1],
					['power', ADA, 4],
				]),
				activeRoll: roll,
			}),
		);
		expect(v).toEqual({ value: 6, base: 6, rank: null, pushes: [] });
	});

	it('is nothing when the target plan is not on the record', () => {
		expect(planDifficulty(demand, env({ plans: [demand] }))).toBeNull();
	});
});

describe('demandPreview: what the prep form shows before there is a demand', () => {
	const target = plan({ id: 20, preparer_id: BEA, plan_type: 'clandestinely_liaise', status: 'pending' });
	const table = (power: [number, number][]) =>
		env({ plans: [target], rankings: ranks(power.map(([p, r]) => ['power', p, r])) });

	it('is the gap alone for a liaison whose preparer outranks the demander, leaving the plans as they were', () => {
		const e = table([
			[BEA, 1],
			[ADA, 3],
		]);
		const v = demandPreview(target, ADA, e);
		expect(v).toMatchObject({ value: 2, base: 0, rank: null });
		expect(v?.pushes).toEqual([{ change: 2, cause: { kind: 'gap', outranker: BEA, outranked: ADA } }]);
		// The stand-in is nowhere: the list holds the target alone, unchanged.
		expect(e.plans).toEqual([target]);
		expect(target).toMatchObject({ id: 20, plan_type: 'clandestinely_liaise', preparer_id: BEA });
	});

	it('is a plain 1 with nothing to explain it when the preparer does not outrank them', () => {
		const v = demandPreview(
			target,
			ADA,
			table([
				[BEA, 3],
				[ADA, 1],
			]),
		);
		expect(v).toEqual({ value: 1, base: 1, rank: null, pushes: [] });
	});
});

describe('planDifficulty: the roll wins once there is one', () => {
	const rk = ranks([['knowledge', ADA, 2]]);
	const knowledge2 = { playerID: ADA, category: 'knowledge', rank: 2, from: 'easy' };

	it("uses the roll made for this plan, and keeps the formula's rank while they agree", () => {
		const roll = { id: 3, plan_id: 10, difficulty: 2, adjusted_difficulty: null } as never;
		expect(planDifficulty(plan(), env({ rankings: rk, activeRoll: roll }))).toEqual({
			value: 2,
			base: 2,
			rank: knowledge2,
			pushes: [],
		});
	});

	it('ignores a roll that belongs to another plan', () => {
		const roll = { id: 3, plan_id: 77, difficulty: 6, adjusted_difficulty: null } as never;
		expect(planDifficulty(plan(), env({ rankings: rk, activeRoll: roll }))?.value).toBe(2);
	});

	it('draws no rank when the roll disagrees with the formula: a rank that explains a number not on screen is worse than none', () => {
		// A Chronicle plan not yet refetched after the cast still counts no artifacts invoked.
		const roll = { id: 3, plan_id: 10, difficulty: 4, adjusted_difficulty: null } as never;
		expect(planDifficulty(plan(), env({ rankings: rk, activeRoll: roll }))).toEqual({
			value: 4,
			base: 4,
			rank: null,
			pushes: [],
		});
	});

	it("falls back to the roll's own value, with no rank, when the formula cannot be worked out", () => {
		// A Spread Rumors target that is not among the assets this client holds.
		const rumor = plan({ plan_type: 'spread_rumors', target_asset_id: 99 });
		const roll = { id: 3, plan_id: 10, difficulty: 4, adjusted_difficulty: null } as never;
		expect(planDifficulty(rumor, env({ rankings: rk }))).toBeNull();
		expect(planDifficulty(rumor, env({ rankings: rk, activeRoll: roll }))).toEqual({
			value: 4,
			base: 4,
			rank: null,
			pushes: [],
		});
	});
});

// The difficulty vote is a hidden ballot: the adjusted difficulty is written only when the last
// vote lands (the same step that reveals it), so a roll carries it as null until then. Once it
// is there the dice panel says "5, up from 3 by the vote", and a piece beside it saying 3
// would be two numbers labelled "difficulty" that disagree: so the piece follows the vote, as a
// push off the base the plan's own rank set.
describe('planDifficulty: the difficulty vote', () => {
	const rk = ranks([['knowledge', ADA, 3]]);
	const rolled = (difficulty: number, adjusted: number | null) =>
		({
			id: 3,
			plan_id: 10,
			difficulty,
			adjusted_difficulty: adjusted,
			stage: adjusted == null ? 'voting' : 'leverage',
		}) as never;

	it("shows the vote's outcome once it has revealed, as a push off the rank's stop", () => {
		const v = planDifficulty(plan(), env({ rankings: rk, activeRoll: rolled(3, 5) }));
		expect(v).toMatchObject({ value: 5, base: 3, rank: { rank: 3, from: 'easy' } });
		expect(v?.pushes).toEqual([{ change: 2, cause: { kind: 'vote' } }]);
	});

	it('follows a vote that lowered it: a negative push, the base unchanged', () => {
		const v = planDifficulty(plan(), env({ rankings: rk, activeRoll: rolled(3, 1) }));
		expect(v).toMatchObject({ value: 1, base: 3 });
		expect(v?.pushes).toEqual([{ change: -2, cause: { kind: 'vote' } }]);
	});

	it("adds the vote after what the plan itself pushed (Chronicle's artifacts, then the vote)", () => {
		const chronicle = plan({
			plan_type: 'chronicle_histories',
			resolution_data: JSON.stringify({ chronicle_histories: { invoked_artifact_ids: [1, 2, 3, 4] } }),
		});
		const v = planDifficulty(chronicle, env({ rankings: rk, activeRoll: rolled(4, 5) }));
		expect(v).toMatchObject({ value: 5, base: 3 });
		expect(v?.pushes).toEqual([
			{ change: 1, cause: { kind: 'artifacts' } },
			{ change: 1, cause: { kind: 'vote' } },
		]);
	});

	it('says nothing of a vote that changed nothing', () => {
		const v = planDifficulty(plan(), env({ rankings: rk, activeRoll: rolled(3, 3) }));
		expect(v).toMatchObject({ value: 3, pushes: [] });
	});

	it('never shows an adjusted value before the reveal: a roll still voting carries none, so the base shows', () => {
		const v = planDifficulty(plan(), env({ rankings: rk, activeRoll: rolled(3, null) }));
		expect(v).toMatchObject({ value: 3, pushes: [] });
	});

	it('still shows the vote when the formula could not be worked out', () => {
		const rumor = plan({ plan_type: 'spread_rumors', target_asset_id: 99 });
		const v = planDifficulty(rumor, env({ rankings: rk, activeRoll: rolled(3, 5) }));
		expect(v).toMatchObject({ value: 5, base: 3, rank: null });
		expect(v?.pushes).toEqual([{ change: 2, cause: { kind: 'vote' } }]);
	});
});

// The words under a bracket are the owner's (round 20): the signed change first, never the
// final number or the track, and names rather than "you" because every seat reads the same line.
describe('pushWords', () => {
	it('starts with the signed change and names the cause', () => {
		expect(pushWords({ change: 2, cause: { kind: 'artifacts' } })).toBe('+2 from artifacts invoked');
		expect(pushWords({ change: 2, cause: { kind: 'peers' } })).toBe('+2 from peers introduced');
		expect(pushWords({ change: 2, cause: { kind: 'vote' } })).toBe('+2 from the vote');
	});

	it('writes a lowered difficulty with a true minus sign', () => {
		expect(pushWords({ change: -1, cause: { kind: 'vote' } })).toBe('−1 from the vote');
	});

	// "+1: bob outranks you", as the owner wrote it: "you" only for the player outranked.
	const gap = { change: 1, cause: { kind: 'gap', outranker: BEA, outranked: ADA } } as const;
	it('says "you" to the screen\'s player when they are the one outranked', () => {
		expect(pushWords(gap, ADA)).toBe(`+1: ${slot(BEA)} outranks you`);
	});

	it("names both players on any other screen, the outranker's included, and on a screen with no player", () => {
		expect(pushWords(gap, CYR)).toBe(`+1: ${slot(BEA)} outranks ${slot(ADA)}`);
		expect(pushWords(gap, BEA)).toBe(`+1: ${slot(BEA)} outranks ${slot(ADA)}`);
		expect(pushWords(gap, null)).toBe(`+1: ${slot(BEA)} outranks ${slot(ADA)}`);
	});
});

// Every panel shows the piece and its "What can happen" until THIS plan's dice land. The
// page's `rollOutcome` follows whichever plan-linked roll is on the table, so a gate on it
// alone brings them back when another plan's roll opens (a counter-propaganda rolls while
// the plan it answers still owes steps).
describe('diceNotYetLanded', () => {
	const open = (over: Record<string, unknown> = {}) => ({ id: 3, plan_id: 10, outcome: null, ...over }) as never;
	const ctx = (rollOutcome: 'make' | 'mar' | null, activeRoll: unknown) => ({ rollOutcome, activeRoll }) as never;

	it("is true before any roll, and while this plan's roll is out", () => {
		expect(diceNotYetLanded(plan(), ctx(null, null))).toBe(true);
		expect(diceNotYetLanded(plan(), ctx(null, open()))).toBe(true);
	});

	it("is false once this plan's roll has an outcome, from either source", () => {
		expect(diceNotYetLanded(plan(), ctx('mar', open()))).toBe(false);
		expect(diceNotYetLanded(plan(), ctx(null, open({ outcome: 'make' })))).toBe(false);
		expect(diceNotYetLanded(plan(), ctx('make', null))).toBe(false);
	});

	it("is false once the plan's choices are committed, even though another plan's roll is open", () => {
		const done = plan({ resolution_data: JSON.stringify({ choice_submitted: true }) });
		const other = open({ plan_id: 77 });
		expect(diceNotYetLanded(done, ctx(null, other))).toBe(false);
	});

	it("is true for a plan that has not rolled when another plan's roll has landed", () => {
		expect(diceNotYetLanded(plan(), ctx('make', open({ plan_id: 77, outcome: 'make' })))).toBe(true);
	});
});

describe('planDifficulty: plans with no roll of their own', () => {
	it('Make War and Clandestinely Liaise have no difficulty to show', () => {
		expect(planDifficulty(plan({ plan_type: 'make_war' }), env())).toBeNull();
		expect(planDifficulty(plan({ plan_type: 'clandestinely_liaise' }), env())).toBeNull();
	});
});
