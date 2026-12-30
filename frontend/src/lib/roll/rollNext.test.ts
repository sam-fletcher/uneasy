// The "Next, …" sentences (DECISIONS "The roll's sheet"), rendered as words from every seat: with no
// Make Demands, and with one that hands the preparer's choices to a stand-in and their gains to a
// keeper (components/plans/standInFixture.ts). ravi prepared the plan, sol is the stand-in, mel the
// keeper, kit anyone else.

import { describe, expect, it } from 'vitest';
import type { Asset, DiceRoll, DiceRollDie, Plan, Ranking } from '#lib/api/index.js';
import { PLAYERS, SEAT, SEATS, withDemand } from '#lib/components/plans/standInFixture.js';
import { plainSlots } from '#lib/slotText.js';
import { BACK_TO_TABLE, nextButton, nextSentence, type NextInput } from './rollNext.js';

const PLAN_ID = 9;

const plan = (plan_type: string, data: Record<string, unknown> = {}, over: Partial<Plan> = {}) =>
	({
		id: PLAN_ID,
		plan_type,
		status: 'resolving',
		preparer_id: SEAT.preparer,
		resolution_data: JSON.stringify(data),
		...over,
	}) as unknown as Plan;

const roll = (outcome: 'make' | 'mar', result: number, difficulty = 4, actor_id: number = SEAT.preparer) =>
	({ outcome, result, difficulty, adjusted_difficulty: null, actor_id }) as DiceRoll;

const asset = (id: number, asset_type: string, owner_id: number, marginalia = 2) =>
	({
		id,
		asset_type,
		owner_id,
		name: `asset ${id}`,
		is_destroyed: false,
		marginalia: Array.from({ length: marginalia }, (_, i) => ({ id: id * 10 + i, is_torn: false })),
	}) as unknown as Asset;

const resources = (n: number) => Array.from({ length: n }, (_, i) => asset(100 + i, 'resource', SEAT.preparer));

type Table = Partial<Omit<NextInput, 'viewerID' | 'plan' | 'roll'>> & { demand?: Parameters<typeof withDemand>[1] };

/** The sentence each seat reads, in SEATS order: ravi, sol, mel, kit. */
function seats(p: Plan, r: DiceRoll, { demand, plans, assets = [], dice = [], rankings = [] }: Table = {}) {
	const all = plans ?? [p, ...((demand ? withDemand(PLAN_ID, demand) : []) as unknown as Plan[])];
	return SEATS.map((viewerID) => {
		const sentence = nextSentence({ plan: p, roll: r, plans: all, assets, dice, rankings, viewerID });
		return sentence == null ? null : plainSlots(sentence, { players: PLAYERS, assets });
	});
}
/** One sentence for everyone but the seat at `yours` (an index into SEATS). */
const from = (they: string, yours: Record<number, string> = {}) => SEATS.map((_, i) => yours[i] ?? they);

describe('Seek Answers', () => {
	const p = plan('seek_answers');
	const two = { assets: resources(2) };

	it('a make names how many the chooser takes', () => {
		expect(seats(p, roll('make', 4))).toEqual(
			from('Next, ravi chooses four options.', { 0: 'Next, you choose four options.' }),
		);
		expect(seats(p, roll('make', 1), { demand: {} })).toEqual(
			from('Next, sol chooses one option.', { 1: 'Next, you choose one option.' }),
		);
	});

	it('a mar adds what is to be broken, and a stand-in breaks the preparer’s', () => {
		expect(seats(p, roll('mar', 3), two)).toEqual(
			from('Next, ravi chooses three options, and breaks a resource.', {
				0: 'Next, you choose three options, and break a resource.',
			}),
		);
		expect(seats(p, roll('mar', 3), { ...two, demand: {} })).toEqual(
			from("Next, sol chooses three options, and breaks one of ravi's resources.", {
				0: 'Next, sol chooses three options, and breaks one of your resources.',
				1: "Next, you choose three options, and break one of ravi's resources.",
			}),
		);
		expect(seats(p, roll('mar', 2), two)[0]).toBe('Next, you choose two options, and break two resources.');
		expect(seats(p, roll('mar', 2), { ...two, demand: {} })[1]).toBe(
			"Next, you choose two options, and break two of ravi's resources.",
		);
	});

	it('names only what can be broken, and nothing to break when nothing is left', () => {
		expect(seats(p, roll('mar', 1), { assets: resources(1) })[0]).toBe(
			'Next, you choose one option, and break a resource.',
		);
		expect(seats(p, roll('mar', 3))[0]).toBe('Next, you choose three options.');
	});

	it('leaves the options out at a result of 0, until a break is made', () => {
		const forced = plan('seek_answers', { choice_auto_applied: true });
		expect(seats(forced, roll('mar', 0), { assets: resources(5) })[0]).toBe('Next, you break four resources.');
		expect(seats(forced, roll('mar', 0))[0]).toBeNull();
		const begun = plan('seek_answers', { choice_auto_applied: true, seek_answers: { mar_self_flaws_applied: 1 } });
		expect(seats(begun, roll('mar', 0), two)[0]).toBeNull();
	});
});

describe('Chronicle Histories', () => {
	it('a make is the chooser’s, a mar everyone’s', () => {
		const p = plan('chronicle_histories');
		expect(seats(p, roll('make', 4), { demand: {} })).toEqual(
			from('Next, sol chooses four options as the scene plays out.', {
				1: 'Next, you choose four options as the scene plays out.',
			}),
		);
		expect(seats(p, roll('mar', 3))).toEqual(from('Next, every player chooses one option.'));
	});
});

describe('Spread Propaganda', () => {
	const p = plan('spread_propaganda');

	it('a make says who the artifact is for, or that its maker keeps it', () => {
		const made = roll('make', 4);
		expect(seats(p, made)).toEqual(from('Next, ravi creates an artifact.', { 0: 'Next, you create an artifact.' }));
		expect(seats(p, made, { demand: {} })).toEqual(
			from('Next, sol creates an artifact for mel.', {
				1: 'Next, you create an artifact for mel.',
				2: 'Next, sol creates an artifact for you.',
			}),
		);
		expect(seats(p, made, { demand: { keepAssets: SEAT.preparer } })[0]).toBe('Next, sol creates an artifact for you.');
		expect(seats(p, made, { demand: { performSteps: SEAT.preparer } })[0]).toBe(
			'Next, you create an artifact for mel.',
		);
		expect(seats(p, made, { demand: { keepAssets: SEAT.standIn } })).toEqual(
			from('Next, sol creates an artifact and keeps it.', { 1: 'Next, you create an artifact and keep it.' }),
		);
	});

	it('a mar asks as many picks as it fell short, or as many as have a target', () => {
		const peer = asset(1, 'peer', SEAT.preparer, 0);
		expect(seats(p, roll('mar', 2), { assets: [peer] })).toEqual(
			from('Next, ravi chooses two options from the mar list.', {
				0: 'Next, you choose two options from the mar list.',
			}),
		);
		// With nothing of the preparer's to give or break and nobody interfering, only one pick has a target.
		expect(seats(p, roll('mar', 1))[0]).toBe('Next, you choose one option from the mar list.');
		const interfered = [{ is_interference: true }] as DiceRollDie[];
		expect(seats(p, roll('mar', 1), { dice: interfered })[0]).toBe('Next, you choose two options from the mar list.');
	});
});

describe('Spread Rumors', () => {
	const about = (owner: number) => ({
		p: plan('spread_rumors', {}, { target_asset_id: 5 }),
		assets: [asset(5, 'peer', owner)],
	});

	it('a make is the chooser’s', () => {
		expect(seats(about(SEAT.standIn).p, roll('make', 4), { demand: {} })[2]).toBe('Next, sol chooses four options.');
	});

	it('a mar is the asset owner’s to write, stand-in or not', () => {
		const { p, assets } = about(SEAT.keeper);
		for (const demand of [undefined, {}]) {
			expect(seats(p, roll('mar', 3), { assets, demand })).toEqual(
				from('Next, mel writes the rumor that spreads about ravi instead.', {
					0: 'Next, mel writes the rumor that spreads about you instead.',
					2: 'Next, you write the rumor that spreads about ravi instead.',
				}),
			);
		}
	});

	it('about the preparer’s own asset, names them once', () => {
		const { p, assets } = about(SEAT.preparer);
		expect(seats(p, roll('mar', 3), { assets })).toEqual(
			from('Next, ravi writes the rumor that spreads about them instead.', {
				0: 'Next, you write the rumor that spreads about you instead.',
			}),
		);
	});
});

describe('Exchange Courtiers', () => {
	const p = plan('exchange_courtiers', { exchange_courtiers: { phase: 'roll' } }, { target_player_id: SEAT.keeper });

	it('a make is the chooser’s to tell, a mar the target’s to answer', () => {
		expect(seats(p, roll('make', 4), { demand: {} })).toEqual(
			from('Next, sol says how the trade went.', { 1: 'Next, you say how the trade went.' }),
		);
		expect(seats(p, roll('mar', 3), { demand: {} })).toEqual(
			from('Next, mel chooses how to respond.', { 2: 'Next, you choose how to respond.' }),
		);
	});
});

describe('Make Introductions', () => {
	const p = plan('make_introductions');

	it('both ways are the chooser’s', () => {
		expect(seats(p, roll('make', 4), { demand: {} })).toEqual(
			from('Next, sol describes each newcomer.', { 1: 'Next, you describe each newcomer.' }),
		);
		expect(seats(p, roll('mar', 3))).toEqual(
			from('Next, ravi settles what became of each newcomer.', {
				0: 'Next, you settle what became of each newcomer.',
			}),
		);
	});
});

describe('Propose Decree', () => {
	const decree = (pd: Record<string, unknown>) => plan('propose_decree', { propose_decree: pd });

	it('a make waits on the signatory’s addendum', () => {
		expect(seats(decree({ signatory_id: SEAT.other }), roll('make', 4), { demand: {} })).toEqual(
			from('Next, kit adds an addendum to the law.', { 3: 'Next, you add an addendum to the law.' }),
		);
	});

	it('a preparer who is the signatory has their stand-in place it', () => {
		const own = decree({ signatory_id: SEAT.preparer });
		expect(seats(own, roll('make', 4))[0]).toBe('Next, you add an addendum to the law.');
		expect(seats(own, roll('make', 4), { demand: {} })[0]).toBe('Next, sol adds an addendum to the law.');
	});

	it('a mar names who amends first, and says nothing until that has been read', () => {
		const marred = decree({ outcome: 'mar', amendment_order: [SEAT.other, SEAT.preparer], signatory_id: 2 });
		expect(seats(marred, roll('mar', 3))).toEqual(
			from('Next, the council may amend the law, starting with kit.', {
				3: 'Next, the council may amend the law, starting with you.',
			}),
		);
		expect(seats(decree({ signatory_id: 2 }), roll('mar', 3))).toEqual(from(null as unknown as string));
	});

	it('a mar with nobody to amend reads as the make does', () => {
		expect(seats(decree({ outcome: 'mar', signatory_id: SEAT.other }), roll('mar', 3))[0]).toBe(
			'Next, kit adds an addendum to the law.',
		);
	});
});

describe('Make Demands', () => {
	const demanded = { id: 8, plan_type: 'seek_answers', preparer_id: SEAT.standIn } as unknown as Plan;
	const p = plan('make_demands', {}, { targeted_plan_id: 8 });
	const power = (ravi: number, sol: number) =>
		[
			{ category: 'power', player_id: SEAT.preparer, rank: ravi },
			{ category: 'power', player_id: SEAT.standIn, rank: sol },
		] as Ranking[];
	const table = { plans: [p, demanded], rankings: power(2, 1) };

	it('a make is drafted in turns, the higher on the power track first', () => {
		expect(seats(p, roll('make', 4), table)).toEqual(
			from('Next, ravi and sol take turns choosing, starting with sol.', {
				0: 'Next, you and sol take turns choosing, starting with sol.',
				1: 'Next, you and ravi take turns choosing, starting with you.',
			}),
		);
		expect(seats(p, roll('make', 4), { ...table, rankings: power(1, 2) })[0]).toBe(
			'Next, you and sol take turns choosing, starting with you.',
		);
	});

	it('a mar lets the target answer', () => {
		expect(seats(p, roll('mar', 3), table)).toEqual(
			from('Next, sol may make a demand of ravi in return.', {
				0: 'Next, sol may make a demand of you in return.',
				1: 'Next, you may make a demand of ravi in return.',
			}),
		);
	});
});

describe('Host Festivity', () => {
	const p = plan('host_festivity', { festivity: {} });

	it('names the guest who rolled, never the host’s stand-in', () => {
		for (const demand of [undefined, {}]) {
			expect(seats(p, roll('mar', 2, 4, SEAT.other), { demand })).toEqual(
				from('Next, kit chooses one option from the mar list.', {
					3: 'Next, you choose one option from the mar list.',
				}),
			);
		}
	});
});

describe('a plan that has moved on', () => {
	const committed = { make_mar_choices: [{ option: 'x' }] };
	const cases: [string, Record<string, unknown>, 'make' | 'mar'][] = [
		['seek_answers', committed, 'make'],
		['chronicle_histories', { chronicle_histories: { make_choices_done: 1 } }, 'make'],
		['chronicle_histories', { ...committed, chronicle_histories: { mar_required_choices: 1 } }, 'mar'],
		['spread_propaganda', { spread_propaganda: { artifact_id: 3 } }, 'make'],
		['spread_propaganda', committed, 'mar'],
		['spread_rumors', committed, 'make'],
		['spread_rumors', { spread_rumors: { counter_rumor_text: 'x' } }, 'mar'],
		['exchange_courtiers', { exchange_courtiers: { phase: 'riposte' } }, 'mar'],
		['make_introductions', { make_introductions: { make_pending: true, drafts: [] } }, 'make'],
		['make_introductions', { make_introductions: { mar_pending: true, peer_count: 0 } }, 'mar'],
		['propose_decree', { propose_decree: { signatory_id: 2, addendum_placed: true } }, 'make'],
		['propose_decree', { propose_decree: { outcome: 'mar', amendment_order: [4], amended_by: [4] } }, 'mar'],
		['make_demands', { make_demands: { draft_choices: [{}] } }, 'make'],
		['make_demands', { make_demands: { counter_demand_placed: true } }, 'mar'],
		['host_festivity', { festivity: { outcomes: { '1': 'make' } } }, 'make'],
	];

	it.each(cases)('%s leaves the sentence out', (type, data, outcome) => {
		const p = plan(type, data, { targeted_plan_id: PLAN_ID, target_player_id: 3 });
		expect(seats(p, roll(outcome, outcome === 'make' ? 4 : 3))).toEqual(from(null as unknown as string));
	});

	it('a resolved plan has no next step', () => {
		const done = plan('seek_answers', {}, { status: 'resolved' });
		expect(seats(done, roll('make', 4))[0]).toBeNull();
	});
});

describe('nextButton', () => {
	const p = plan('seek_answers');
	const step = { label: 'Choose the options', yours: true, planID: PLAN_ID };
	const button = (over: Partial<Parameters<typeof nextButton>[0]> = {}) =>
		nextButton({ plan: p, roll: roll('make', 4), viewerID: SEAT.preparer, step, ...over });

	it('is the next step’s heading when that step is yours', () => {
		expect(button()).toEqual({ label: 'Choose the options', toStep: true });
	});

	it('is otherwise the way back: not your step, another plan’s, or none', () => {
		for (const other of [{ ...step, yours: false }, { ...step, planID: 4 }, null]) {
			expect(button({ step: other })).toEqual({ label: BACK_TO_TABLE, toStep: false });
		}
	});

	it('at a festivity says what the guest will do, and never "The festivity"', () => {
		const party = plan('host_festivity', { festivity: {} });
		const here = { label: 'The festivity', yours: true, planID: PLAN_ID };
		const guest = roll('make', 4, 4, SEAT.other);
		expect(button({ plan: party, roll: guest, viewerID: SEAT.other, step: here })).toEqual({
			label: 'Choose one option',
			toStep: true,
		});
		expect(button({ plan: party, roll: guest, viewerID: SEAT.preparer, step: here })).toEqual({
			label: BACK_TO_TABLE,
			toStep: false,
		});
		const chosen = plan('host_festivity', { festivity: { outcomes: { '4': 'make' } } });
		expect(button({ plan: chosen, roll: guest, viewerID: SEAT.other, step: here })).toEqual({
			label: BACK_TO_TABLE,
			toStep: false,
		});
	});
});
