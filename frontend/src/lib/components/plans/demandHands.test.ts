import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import type { Component } from 'svelte';
import ExchangeCourtiersPanel from './ExchangeCourtiersPanel.svelte';
import ProposeDecreePanel from './ProposeDecreePanel.svelte';
import SpreadPropagandaPanel from './SpreadPropagandaPanel.svelte';
import SpreadRumorsPanel from './SpreadRumorsPanel.svelte';
import HostChoosing from './festivity/HostChoosing.svelte';
import Arrival from './introductions/Arrival.svelte';
import ResolvePeer from './introductions/ResolvePeer.svelte';
import RollPhase from './duel/RollPhase.svelte';
import ThingsWeShare from './liaise/ThingsWeShare.svelte';
import { liaiseSeats, clStateOf } from './liaise/shared';
import DemandHandBeside from './demand/DemandHandBeside.svelte';
import { demandHandFor } from './demand/demandHand';
import { demandLineFacts } from './demand/demandLine';
import { NAME, PLAYERS, SEAT, SEATS, textOf, withDemand, type Seat } from './standInFixture';
import type { PlanContext } from './types';
import { copyContext } from '#lib/plans/copyContext.js';
import { hostMakeDraft } from '#lib/festivityDraft.svelte.js';
import { SECRET_COUNTS_KEY } from '#lib/secretCountsContext.js';
import { createRawSnippet } from 'svelte';
import type { FestRes } from './festivity/options';

// The red demand hand (DemandHand.svelte), drawn beside each pick that gives the preparer an asset
// a "keep assets" winner now receives, from every seat that sees the step. The table of which picks
// those are is demand/assetGains.ts and is checked against the option lists in assetGains.test.ts;
// this file checks what is drawn: the hand is there from every seat, with the Make Demands winner's
// name; it is gone when nothing is demanded or the preparer keeps the assets themself; and the
// picks that give nothing (a mar's take, a rumor, a look) never carry one.

const PLAN_ID = 9;
const DEMANDER = NAME[SEAT.keeper]; // withDemand drafts the demand with the keeper as its preparer

const peer = (id: number, name: string, owner_id: number) => ({
	id,
	name,
	owner_id,
	asset_type: 'peer',
	is_destroyed: false,
	is_main_character: false,
	is_leveraged: false,
	secret_count: 0,
	marginalia: [] as unknown[],
});

type Demand = boolean | Parameters<typeof withDemand>[1];

function ctxFor(plan: Record<string, unknown>, seat: Seat, extra: Record<string, unknown> = {}): PlanContext {
	const { demand = true, copyOf, ...rest } = extra as { demand?: Demand; copyOf?: Seat };
	return copyContext(
		{
			gameID: 1,
			currentRow: 5,
			endingMode: null,
			plans: [plan, ...(demand ? withDemand(PLAN_ID, demand === true ? {} : demand) : [])] as never,
			assets: [peer(5, 'Lord Vane', SEAT.other), peer(6, 'Dame Orr', SEAT.preparer)] as never,
			players: PLAYERS as never,
			rankings: [],
			currentPlayerID: seat,
			focusPlayerID: null,
			isFocusPlayer: false,
			rollActive: false,
			rollOutcome: null,
			activeRoll: null,
			onRollCreated: () => {},
			onPlansChanged: () => {},
			onPlanPrepared: () => {},
			readOnly: false,
			prepDraft: null,
			emitPrepDraft: () => {},
			...rest,
		} as PlanContext,
		copyOf ?? null,
	);
}

function panelHTML(
	component: Component<any>,
	planType: string,
	resolution: Record<string, unknown>,
	seat: Seat,
	extra: Record<string, unknown> = {},
	planExtra: Record<string, unknown> = {},
): string {
	const plan = {
		id: PLAN_ID,
		plan_type: planType,
		status: 'resolving',
		preparer_id: SEAT.preparer,
		preparation_notes: 'x',
		resolution_data: JSON.stringify(resolution),
		...planExtra,
	};
	return render(component, { props: { ctx: ctxFor(plan, seat, extra), plan: plan as never, mode: 'resolve' } }).body;
}

const made = (outcome: 'make' | 'mar') => ({
	rollOutcome: outcome,
	activeRoll: { id: 4, plan_id: PLAN_ID, status: 'resolved', result: 1, difficulty: 2 },
});

/** A watcher's copy: every seat but the one acting sees the actor's screen (copyContext). */
const watching = (seat: Seat, actor: Seat) => (seat === actor ? {} : { copyOf: actor });

/** The gains of every hand drawn in `html`. */
const hands = (html: string) => [...html.matchAll(/data-gain="([^"]+)"/g)].map((m) => m[1]);
/** Each hand with the words of the pick it is beside: the text of the `.beside` row that holds both,
 *  as `[gain, words]`. `hands` says which picks carry one; this says the hand is on that pick. */
function beside(html: string): [string, string][] {
	const src = html.replace(/<!--[\s\S]*?-->/g, '');
	return [...src.matchAll(/<div class="beside[^"]*">/g)].map((open) => {
		const tags = /<div\b|<\/div>/g;
		tags.lastIndex = open.index + open[0].length;
		for (let depth = 1, t = tags.exec(src); t; t = tags.exec(src)) {
			depth += t[0] === '</div>' ? -1 : 1;
			if (depth === 0) break;
		}
		const block = src.slice(open.index, tags.lastIndex);
		const words = block
			.replace(/<[^>]+>/g, ' ')
			.replace(/\s+/g, ' ')
			.trim();
		return [/data-gain="([^"]+)"/.exec(block)?.[1] ?? '', words];
	});
}
/** That the hands are exactly these, each beside the pick its words name. */
function expectBeside(html: string, expected: [string, string | RegExp][]) {
	const found = beside(html);
	expect(found.map(([gain]) => gain)).toEqual(expected.map(([gain]) => gain));
	expected.forEach(([gain, words], i) => expect(found[i]![1], gain).toMatch(words));
}
/** The accessible names of the hand buttons. */
const handNames = (html: string) => [...html.matchAll(/aria-label="(About [^"]*demand)"/g)].map((m) => m[1]);

describe('who sees a hand', () => {
	const plan = { id: PLAN_ID, plan_type: 'spread_rumors', preparer_id: SEAT.preparer } as never;
	const who = (demand: Demand) =>
		demandHandFor(plan, [plan, ...(demand ? withDemand(PLAN_ID, demand === true ? {} : demand) : [])] as never)
			?.demanderID ?? null;

	it('names the Make Demands winner, not the keeper, as whose demand it is', () => {
		// The demand's preparer is the keeper in the fixture, so give the keeper's seat to someone else.
		expect(who({ keepAssets: SEAT.other })).toBe(SEAT.keeper);
	});

	it('has none when nothing is demanded', () => {
		expect(who(false)).toBeNull();
	});

	it('has none when the preparer keeps the assets themself, whoever performs the steps', () => {
		expect(who({ keepAssets: SEAT.preparer })).toBeNull();
		expect(who({ keepAssets: SEAT.preparer, performSteps: SEAT.standIn })).toBeNull();
	});

	it('has one when someone else keeps them, even if the preparer performs the steps', () => {
		expect(who({ performSteps: SEAT.preparer })).toBe(SEAT.keeper);
	});

	it('has none for a demand that was not made', () => {
		const pending = withDemand(PLAN_ID).map((d) => ({ ...d, status: 'resolving' }));
		expect(demandHandFor(plan, [plan, ...pending] as never)).toBeNull();
	});
});

describe('DemandHandBeside', () => {
	const body = createRawSnippet(() => ({ render: () => '<p id="pick">the pick</p>' }));
	const draw = (demand: Demand) => {
		const plan = { id: PLAN_ID, plan_type: 'spread_rumors', preparer_id: SEAT.preparer };
		return render(DemandHandBeside as Component<any>, {
			props: {
				plan,
				plans: [plan, ...(demand ? withDemand(PLAN_ID, demand === true ? {} : demand) : [])],
				players: PLAYERS,
				gain: 'spread_rumors/make/take_asset',
				children: body,
			},
		}).body;
	};

	it('draws the pick and a hand beside it, never inside it, named for the Make Demands winner', () => {
		const out = draw(true);
		expect(out).toContain('<p id="pick">the pick</p>');
		expect(handNames(out)).toEqual([`About ${DEMANDER}'s demand`]);
		// A button of its own, after the pick, not within it.
		expect(out.indexOf('</p>')).toBeLessThan(out.indexOf('<button'));
		expect(out).toContain('data-reads');
	});

	it('draws the pick exactly as it was, with no wrapper, when there is no hand', () => {
		const bare = (html: string) => html.replace(/<!--.*?-->/g, '');
		expect(bare(draw(false))).toBe('<p id="pick">the pick</p>');
		expect(bare(draw({ keepAssets: SEAT.preparer }))).toBe('<p id="pick">the pick</p>');
	});
});

describe('Spread Rumors', () => {
	const rumors = (seat: Seat, demand: Demand, outcome: 'make' | 'mar') =>
		panelHTML(
			SpreadRumorsPanel,
			'spread_rumors',
			{ spread_rumors: { pre_roll_done: true, rumor_text: 'x' } },
			seat,
			{ demand, ...made(outcome) },
			{ target_asset_id: 5 },
		);
	const consent = (seat: Seat, outcome: 'make' | 'mar') =>
		panelHTML(
			SpreadRumorsPanel,
			'spread_rumors',
			{
				spread_rumors: {
					pre_roll_done: true,
					rumor_text: 'x',
					pending_take_consent: {
						choices: ['take_asset'],
						result: outcome,
						asset_ids: [5],
						victim_id: SEAT.other,
						requested_by: SEAT.standIn,
					},
				},
			},
			seat,
			{ demand: true, ...made(outcome), ...watching(seat, SEAT.other) },
			{ target_asset_id: 5 },
		);

	it.each(SEATS)('a make: one hand, on the take, from every seat (seat %i)', (seat) => {
		expectBeside(rumors(seat, true, 'make'), [['spread_rumors/make/take_asset', /Take an asset from/]]);
	});

	it('a make: no hand with no demand, or when the preparer keeps the assets', () => {
		expect(hands(rumors(SEAT.preparer, false, 'make'))).toEqual([]);
		expect(hands(rumors(SEAT.standIn, { keepAssets: SEAT.preparer }, 'make'))).toEqual([]);
	});

	it("a mar: none, since the aggressor's take is not the preparer's gain", () => {
		expect(hands(rumors(SEAT.preparer, true, 'mar'))).toEqual([]);
	});

	it.each(SEATS)("the owner's consent to a make's take carries the hand (seat %i)", (seat) => {
		expectBeside(consent(seat, 'make'), [['spread_rumors/step/take_consent', /Consent needed/]]);
	});

	it("the owner's consent to a mar's take carries none", () => {
		expect(hands(consent(SEAT.other, 'mar'))).toEqual([]);
	});
});

describe('Exchange Courtiers', () => {
	const courtiers = (seat: Seat, outcome: 'make' | 'mar', demand: Demand = true) =>
		panelHTML(
			ExchangeCourtiersPanel,
			'exchange_courtiers',
			{ exchange_courtiers: { fair_trade_asset_id: 6, fair_trade_accepted: false } },
			seat,
			{ demand, ...made(outcome) },
			{ target_player_id: SEAT.other, target_asset_id: 5 },
		);

	it.each(SEATS)('a make: one hand for the step, not one per option (seat %i)', (seat) => {
		expectBeside(courtiers(seat, 'make'), [['exchange_courtiers/step/make', /^Make options/]]);
	});

	it.each(SEATS)('a mar: the hand is on the fair trade alone, never the riposte or the forfeit (seat %i)', (seat) => {
		expectBeside(courtiers(seat, 'mar'), [['exchange_courtiers/mar/fair_trade', /A Fair Trade/]]);
	});

	it('none when nothing is demanded', () => {
		expect(hands(courtiers(SEAT.preparer, 'make', false))).toEqual([]);
		expect(hands(courtiers(SEAT.other, 'mar', false))).toEqual([]);
	});

	const offered = (seat: Seat, demand: Demand) =>
		panelHTML(
			ExchangeCourtiersPanel,
			'exchange_courtiers',
			{ exchange_courtiers: { fair_trade_asset_id: 6 } },
			seat,
			{ demand },
			{ target_player_id: SEAT.other, target_asset_id: 5 },
		);

	it('the offered trade: the hand is on Accept, never on Decline', () => {
		expectBeside(offered(SEAT.preparer, true), [['exchange_courtiers/step/fair_trade_accept', /^Accept[^]*$/]]);
		expect(beside(offered(SEAT.preparer, true))[0]![1]).not.toContain('Decline');
		expect(hands(offered(SEAT.preparer, false))).toEqual([]);
		expect(hands(offered(SEAT.preparer, { keepAssets: SEAT.preparer }))).toEqual([]);
	});

	it('the accepted trade has already moved the peer: no hand on a make then', () => {
		const accepted = panelHTML(
			ExchangeCourtiersPanel,
			'exchange_courtiers',
			{ exchange_courtiers: { fair_trade_asset_id: 6, fair_trade_accepted: true } },
			SEAT.preparer,
			made('make'),
			{ target_player_id: SEAT.other, target_asset_id: 5 },
		);
		expect(hands(accepted)).not.toContain('exchange_courtiers/step/make');
	});
});

describe('Propose Decree', () => {
	const enact = (seat: Seat, outcome: 'make' | 'mar', demand: Demand = true) =>
		panelHTML(
			ProposeDecreePanel,
			'propose_decree',
			{
				propose_decree: {
					signatory_id: SEAT.other,
					signatory_player_ids: [SEAT.preparer, SEAT.other],
					debate_started: true,
					outcome,
					addendum_placed: true,
				},
			},
			seat,
			{ ...made(outcome), demand, ...(demand === true ? watching(seat, SEAT.standIn) : {}) },
		);

	it.each(SEATS)('a make: one hand on the enacting, which creates the resource (seat %i)', (seat) => {
		expectBeside(enact(seat, 'make'), [['propose_decree/step/enact', /[Ee]nact|law/]]);
	});

	it('a mar creates no resource: no hand', () => {
		expect(hands(enact(SEAT.standIn, 'mar'))).toEqual([]);
	});

	it('no hand when nothing is demanded', () => {
		expect(hands(enact(SEAT.preparer, 'make', false))).toEqual([]);
	});
});

describe('Spread Propaganda', () => {
	const artifact = (seat: Seat, demand: Demand = true) =>
		panelHTML(
			SpreadPropagandaPanel,
			'spread_propaganda',
			{
				spread_propaganda: { pre_roll_done: true, artifact_required: true },
				choice_auto_applied: true,
				make_mar_choices: [{ option: 'create_artifact' }],
			},
			seat,
			{ demand, ...made('make'), ...(demand === true ? watching(seat, SEAT.standIn) : {}) },
		);
	const mar = (seat: Seat) =>
		panelHTML(
			SpreadPropagandaPanel,
			'spread_propaganda',
			{ spread_propaganda: { pre_roll_done: true } },
			seat,
			made('mar'),
		);

	it.each(SEATS)('a make: the hand is on the step that creates the artifact (seat %i)', (seat) => {
		expectBeside(artifact(seat), [['spread_propaganda/make/create_artifact', /sets society ablaze/]]);
	});

	it('no hand with no demand', () => {
		expect(hands(artifact(SEAT.standIn, false))).toEqual([]);
	});

	it('a mar: none of its four options gives the preparer an asset', () => {
		for (const seat of SEATS) expect(hands(mar(seat))).toEqual([]);
	});
});

describe('Make Introductions, the arrival of a make', () => {
	const arrival = (demand: Demand, planPatch: Record<string, unknown> = {}) => {
		const plan = { id: PLAN_ID, plan_type: 'make_introductions', preparer_id: SEAT.preparer, ...planPatch };
		const ctx = ctxFor(plan, SEAT.standIn, { demand });
		return render(Arrival as Component<any>, {
			props: {
				ctx,
				plan,
				scene: { arrivingDraft: { id: 'd1', name: 'Lady Vane' }, arrivalsOwed: 1 },
			},
			context: new Map([[SECRET_COUNTS_KEY, null]]),
		}).body;
	};

	it('carries the hand', () => {
		expectBeside(arrival(true), [['make_introductions/make/peers_arrive', /Describe each newcomer/]]);
	});

	it('carries none with no demand', () => {
		expect(hands(arrival(false))).toEqual([]);
	});
});

describe('Host Festivity, the host’s own makes', () => {
	const plan = {
		id: PLAN_ID,
		game_id: 1,
		plan_type: 'host_festivity',
		status: 'resolving',
		preparer_id: SEAT.preparer,
	};
	const fest = (): FestRes => ({
		guests: [SEAT.preparer, SEAT.other],
		outcomes: { [String(SEAT.other)]: 'opt_out' },
		guestMakes: {},
		guestMars: {},
		hostMakesTaken: [],
		guestRollIDs: {},
		guestIOUs: [],
		hostMarInsists: [],
		unchosenHostMars: [],
		acceptDuels: [],
		pendingDuelPlanID: null,
		pendingChallenge: null,
		centeredAssetIDs: [],
		centeredDrafts: [],
		availability: {} as never,
	});
	const choosing = (amHost: boolean, demand: Demand) => {
		hostMakeDraft.begin(PLAN_ID, null);
		return render(HostChoosing as Component<any>, {
			props: {
				plan,
				plans: [plan, ...(demand ? withDemand(PLAN_ID, demand === true ? {} : demand) : [])],
				fest: fest(),
				players: PLAYERS,
				assets: [],
				amHost,
				blockedByOtherRoll: false,
				activeRollerID: null,
				onPlansChanged: () => {},
			},
		}).body;
	};

	it.each([true, false])(
		'the peer they introduce or take, and the duel, carry it; a rumor does not (host: %s)',
		(amHost) => {
			expectBeside(choosing(amHost, true), [
				['host_festivity/make/introduce_peer', /^Introduce a new peer/],
				['host_festivity/make/take_center_peer', /^Take an available peer/],
				['host_festivity/make/challenge_duel', /^Propose a duel/],
			]);
		},
	);

	it('none with no demand', () => {
		expect(hands(choosing(true, false))).toEqual([]);
	});
});

describe('Clandestinely Liaise, the gift', () => {
	const plan = {
		id: PLAN_ID,
		plan_type: 'clandestinely_liaise',
		preparer_id: SEAT.preparer,
		status: 'resolving',
		resolution_data: JSON.stringify({ liaise: { partner_id: SEAT.other, phase: 'things_we_share' } }),
	};
	const share = (seat: Seat, demand: Demand) => {
		const ctx = ctxFor(plan, seat, { demand, ...(demand === true ? watching(seat, SEAT.standIn) : {}) });
		const seats = liaiseSeats(ctx, plan as never, clStateOf(plan as never));
		return render(ThingsWeShare as Component<any>, {
			props: { ctx, plan, seats, error: '' },
			context: new Map([[SECRET_COUNTS_KEY, null]]),
		}).body;
	};

	it.each([SEAT.preparer, SEAT.standIn, SEAT.keeper])(
		"the preparer's seat, whoever fills it, has the hand on the gift, in every copy of it (seat %i)",
		(seat) => {
			expectBeside(share(seat, true), [['clandestinely_liaise/share/take_gift', /^Take a gift/]]);
		},
	);

	it("the partner's own seat has none: their gift is their own", () => {
		const own = ctxFor(plan, SEAT.other, { demand: true });
		const seats = liaiseSeats(own, plan as never, clStateOf(plan as never));
		const out = render(ThingsWeShare as Component<any>, {
			props: { ctx: own, plan, seats, error: '' },
			context: new Map([[SECRET_COUNTS_KEY, null]]),
		}).body;
		expect(hands(out)).toEqual([]);
	});

	it('none with no demand', () => {
		expect(hands(share(SEAT.preparer, false))).toEqual([]);
	});
});

describe('Make Introductions, a delayed newcomer’s arrival', () => {
	const ORIGIN = 8;
	const origin = { id: ORIGIN, plan_type: 'make_introductions', status: 'resolved', preparer_id: SEAT.preparer };
	const plan = {
		id: PLAN_ID,
		plan_type: 'make_introductions',
		status: 'resolving',
		preparer_id: SEAT.preparer,
		resolution_data: JSON.stringify({ make_introductions: { delayed_arrival: true, original_plan_id: ORIGIN } }),
	};
	const plans = (keepAssets?: Seat) => [plan, origin, ...withDemand(ORIGIN, keepAssets ? { keepAssets } : {})];

	it('opens the card of the demand on the introduction, which is the one with the draws', () => {
		expect(demandHandFor(plan as never, plans() as never)).toEqual({ demanderID: SEAT.keeper, planID: ORIGIN });
	});

	it.each(SEATS)('carries the hand on the arrival step (seat %i)', (seat) => {
		const out = render(Arrival as Component<any>, {
			props: {
				ctx: ctxFor(plan, seat, { demand: false, plans: plans(), ...watching(seat, SEAT.preparer) }),
				plan,
				scene: { arrivingDraft: { id: 'd1', name: 'Lady Vane' }, arrivalsOwed: 1 },
				delayed: true,
			},
			context: new Map([[SECRET_COUNTS_KEY, null]]),
		}).body;
		expectBeside(out, [['make_introductions/mar/delayed', /Describe each newcomer/]]);
	});

	it('has none when the preparer keeps the assets', () => {
		expect(demandHandFor(plan as never, plans(SEAT.preparer) as never)).toBeNull();
	});
});

describe('Make Introductions, the fates of a mar', () => {
	const fates = (demand: Demand, used: string[] = []) => {
		const plan = { id: PLAN_ID, plan_type: 'make_introductions', preparer_id: SEAT.preparer };
		return render(ResolvePeer as Component<any>, {
			props: {
				ctx: ctxFor(plan, SEAT.standIn, { demand }),
				plan,
				scene: {
					unresolvedDrafts: [{ id: 'd1', name: 'Lady Vane' }],
					usedOutcomes: new Map(used.map((k) => [k, 'Sir Oswin'])),
					outcomesAwaitingWriting: 0,
				},
			},
			context: new Map([[SECRET_COUNTS_KEY, null]]),
		}).body;
	};

	it('the hands are on the fates that bring the newcomer to the preparer’s retinue, now or later', () => {
		expectBeside(fates(true), [
			['make_introductions/mar/broken_arrival', /^Not who you thought/],
			['make_introductions/mar/delayed', /^Delayed/],
			['make_introductions/mar/broken_journey', /^Broken journey/],
		]);
	});

	it('a used fate keeps its hand, whose button is not disabled with it', () => {
		const out = fates(true, ['broken_arrival']);
		expectBeside(out, [
			['make_introductions/mar/broken_arrival', /^Not who you thought/],
			['make_introductions/mar/delayed', /^Delayed/],
			['make_introductions/mar/broken_journey', /^Broken journey/],
		]);
		expect(out.match(/<button[^>]*demand-hand-button[^>]*>/g)?.join(' ')).not.toContain('disabled');
	});

	it('none with no demand, or when the preparer keeps the assets', () => {
		expect(hands(fates(false))).toEqual([]);
		expect(hands(fates({ keepAssets: SEAT.preparer }))).toEqual([]);
	});
});

describe('Propose Duel, the claim', () => {
	const FESTIVITY = 20;
	const claim = (
		rollOutcome: 'make' | 'mar',
		demand: Demand,
		/** The host of the festivity the duel is fought at, demanded against in place of the duel. */
		host?: Seat,
	) => {
		const plan = { id: PLAN_ID, plan_type: 'propose_duel', preparer_id: SEAT.preparer, target_player_id: SEAT.other };
		const festivity = {
			id: FESTIVITY,
			plan_type: 'host_festivity',
			status: 'resolving',
			preparer_id: host,
			resolution_data: JSON.stringify({ festivity: { pending_duel_plan_id: PLAN_ID } }),
		};
		const demanded = host ? FESTIVITY : PLAN_ID;
		return render(RollPhase as Component<any>, {
			props: {
				plan,
				plans: [
					plan,
					...(host ? [festivity] : []),
					...(demand ? withDemand(demanded, demand === true ? {} : demand) : []),
				],
				duelRes: { phase: 'roll' },
				players: PLAYERS,
				assets: [peer(5, 'Lord Vane', SEAT.other), peer(6, 'Dame Orr', SEAT.preparer)],
				currentPlayerID: SEAT.standIn,
				stakes: [
					{ id: 1, plan_id: PLAN_ID, player_id: SEAT.other, asset_id: 5 },
					{ id: 2, plan_id: PLAN_ID, player_id: SEAT.preparer, asset_id: 6 },
				],
				activeRoll: { id: 4, plan_id: PLAN_ID, status: 'resolved', result: 1, difficulty: 1 },
				rollOutcome,
				onPlansChanged: () => {},
			},
			context: new Map([[SECRET_COUNTS_KEY, null]]),
		}).body;
	};

	it('a make: the hand is beside what the preparer’s side takes', () => {
		expectBeside(claim('make', true), [['propose_duel/step/claim', /takes? 1 staked asset/]]);
	});

	it('a mar, where the opponent takes, has none; nor does a make with no demand', () => {
		expect(hands(claim('mar', true))).toEqual([]);
		expect(hands(claim('make', false))).toEqual([]);
	});

	const text = (html: string) => textOf(html);

	it('a host who challenged at their festivity and won: the hand, and the keeper takes', () => {
		const out = claim('make', true, SEAT.preparer);
		expectBeside(out, [['propose_duel/step/claim', /mel takes 1 staked asset from kit \./]]);
	});

	it('a host who was challenged and won: the hand, and the line says whom the host takes for', () => {
		const out = claim('mar', true, SEAT.other);
		expectBeside(out, [
			['host_festivity/step/duel_claim', /kit may take 1 staked asset from ravi for mel , or spare ravi \./],
		]);
	});

	it('the guest’s winnings have neither', () => {
		expect(hands(claim('mar', true, SEAT.preparer))).toEqual([]);
		expect(text(claim('mar', true, SEAT.preparer))).toContain('kit may take 1 staked asset from ravi, or spare them.');
		expect(hands(claim('make', true, SEAT.other))).toEqual([]);
	});

	it('a keeper who is the loser is never said to take from themself', () => {
		const mar = text(claim('mar', { keepAssets: SEAT.preparer }, SEAT.other));
		expect(mar).toContain('kit may take 1 staked asset from ravi, or spare them. Anything taken stays with ravi.');
		const make = text(claim('make', { keepAssets: SEAT.other }, SEAT.preparer));
		expect(make).toContain('ravi takes 1 staked asset from kit. Anything taken stays with kit.');
	});
});

describe('the card a hand on a second plan opens', () => {
	const ORIGIN = 8;
	const FESTIVITY = 20;
	const origin = { id: ORIGIN, plan_type: 'make_introductions', status: 'resolved', preparer_id: SEAT.preparer };
	const arrival = {
		id: PLAN_ID,
		plan_type: 'make_introductions',
		status: 'resolving',
		preparer_id: SEAT.preparer,
		resolution_data: JSON.stringify({ make_introductions: { delayed_arrival: true, original_plan_id: ORIGIN } }),
	};
	const duel = { id: PLAN_ID, plan_type: 'propose_duel', preparer_id: SEAT.preparer, target_player_id: SEAT.other };
	const festivity = {
		id: FESTIVITY,
		plan_type: 'host_festivity',
		status: 'resolving',
		preparer_id: SEAT.preparer,
		resolution_data: JSON.stringify({ festivity: { pending_duel_plan_id: PLAN_ID } }),
	};

	/** The rows of the card the hand on `plan` opens, as `[clause, "N/A" or the holder]`. */
	const card = (plan: { id: number }, plans: unknown[], claim?: 'make') => {
		const hand = demandHandFor(plan as never, plans as never, claim)!;
		const demanded = (plans as { id: number }[]).find((p) => p.id === hand.planID)!;
		const facts = demandLineFacts(demanded as never, plans as never, plan.id)!;
		return facts.rows.map((r) => [r.clause, r.na ? 'N/A' : r.holderID]);
	};
	const onlyAssets = [
		['choices', 'N/A'],
		['assets', SEAT.keeper],
		['leverage', 'N/A'],
		['target', 'N/A'],
	];

	it('a festival duel’s claim: only the assets row is live', () => {
		expect(card(duel, [duel, festivity, ...withDemand(FESTIVITY)], 'make')).toEqual(onlyAssets);
	});

	it('a delayed newcomer’s arrival: only the assets row is live', () => {
		expect(card(arrival, [arrival, origin, ...withDemand(ORIGIN)])).toEqual(onlyAssets);
	});

	it('an arrival with its own demand keeps that demand’s rows', () => {
		const rows = card(arrival, [arrival, origin, ...withDemand(ORIGIN), ...withDemand(PLAN_ID)]);
		expect(rows).toContainEqual(['choices', SEAT.standIn]);
	});
});
