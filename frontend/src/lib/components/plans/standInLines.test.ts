import { beforeAll, describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';
import type { Component } from 'svelte';
import ExchangeCourtiersPanel from './ExchangeCourtiersPanel.svelte';
import HostFestivityPanel from './HostFestivityPanel.svelte';
import ProposeDecreePanel from './ProposeDecreePanel.svelte';
import SpreadPropagandaPanel from './SpreadPropagandaPanel.svelte';
import TargetPlanDemandOverlay from './demand/TargetPlanDemandOverlay.svelte';
import { ACTIVE_ROLL_KEY } from './demand/activeRollContext';
import { liaiseSeats, clStateOf } from './liaise/shared';
import { planActors, resolutionActorID } from './shared';
import { NAME, PLAYERS, SEAT, SEATS, textOf, withDemand, type Seat } from './standInFixture';
import type { PlanContext } from './types';

// Lines that name who acts or who receives, from every seat, with a Make Demands that
// split the two redirects between two different players (`standInFixture.ts`). Each
// one was wrong once for a seat nobody rendered: "you" said to a stand-in for the
// preparer, or "the preparer" said where a keep_assets winner receives.

const PLAN_ID = 9;
const peer = (id: number, name: string, owner_id: number) => ({
	id, name, owner_id, asset_type: 'peer', is_destroyed: false, is_main_character: false,
	is_leveraged: false, secret_count: 0, marginalia: [] as unknown[],
});

function ctxFor(plan: Record<string, unknown>, seat: Seat, extra: Record<string, unknown> = {}): PlanContext {
	const { demand = true, ...rest } = extra as { demand?: boolean | Parameters<typeof withDemand>[1] };
	return {
		gameID: 1, currentRow: 5, endingMode: null,
		plans: [plan, ...(demand ? withDemand(PLAN_ID, demand === true ? {} : demand) : [])] as never,
		assets: [peer(5, 'Lord Vane', SEAT.other), peer(6, 'Dame Orr', SEAT.preparer)] as never,
		players: PLAYERS as never, rankings: [], currentPlayerID: seat, focusPlayerID: null, isFocusPlayer: false,
		rollActive: false, rollOutcome: null, activeRoll: null,
		onRollCreated: () => {}, onPlansChanged: () => {}, onPlanPrepared: () => {},
		readOnly: false, prepDraft: null, emitPrepDraft: () => {},
		...rest,
	} as PlanContext;
}

function panel(
	component: Component<any>, planType: string, resolution: Record<string, unknown>,
	seat: Seat, extra: Record<string, unknown> = {}, planExtra: Record<string, unknown> = {},
): string {
	const plan = {
		id: PLAN_ID, plan_type: planType, status: 'resolving', preparer_id: SEAT.preparer,
		preparation_notes: 'x', resolution_data: JSON.stringify(resolution), ...planExtra,
	};
	return textOf(render(component, { props: { ctx: ctxFor(plan, seat, extra), plan: plan as never, mode: 'resolve' } }).body);
}

const made = (outcome: 'make' | 'mar') => ({
	rollOutcome: outcome,
	activeRoll: { id: 4, plan_id: PLAN_ID, status: 'resolved', result: 1, difficulty: 2 },
});

describe('planActors', () => {
	const plan = { id: PLAN_ID, preparer_id: SEAT.preparer } as never;

	it('is the preparer for both when nothing is demanded', () => {
		expect(planActors(plan, [plan])).toEqual({ deciderID: SEAT.preparer, recipientID: SEAT.preparer });
	});

	it('splits the decider from the recipient when the demand hands them to two players', () => {
		expect(planActors(plan, [plan, ...withDemand(PLAN_ID)] as never))
			.toEqual({ deciderID: SEAT.standIn, recipientID: SEAT.keeper });
	});

	it('keeps each redirect apart: the preparer may hold one and not the other', () => {
		const keepsAssets = planActors(plan, [plan, ...withDemand(PLAN_ID, { keepAssets: SEAT.preparer })] as never);
		expect(keepsAssets).toEqual({ deciderID: SEAT.standIn, recipientID: SEAT.preparer });
		const performsSteps = planActors(plan, [plan, ...withDemand(PLAN_ID, { performSteps: SEAT.preparer })] as never);
		expect(performsSteps).toEqual({ deciderID: SEAT.preparer, recipientID: SEAT.keeper });
	});

	it('ignores a demand that has not been made, as the server does', () => {
		const pending = withDemand(PLAN_ID).map(d => ({ ...d, status: 'resolving' }));
		expect(planActors(plan, [plan, ...pending] as never))
			.toEqual({ deciderID: SEAT.preparer, recipientID: SEAT.preparer });
	});

	it('agrees with resolutionActorID, which every panel already gates its forms on', () => {
		const all = [plan, ...withDemand(PLAN_ID)] as never;
		expect(resolutionActorID(plan, all)).toBe(planActors(plan, all).deciderID);
	});
});

describe('Exchange Courtiers, a make', () => {
	const make = (seat: Seat, extra: Record<string, unknown> = {}) =>
		panel(ExchangeCourtiersPanel, 'exchange_courtiers', { exchange_courtiers: { fair_trade_asset_id: 6, fair_trade_accepted: false } }, seat,
			{ ...made('make'), ...extra }, { target_player_id: SEAT.other, target_asset_id: 5 });

	it.each(SEATS)('says the preparer beat the difficulty, and "you" only to the preparer (seat %i)', (seat) => {
		const t = make(seat);
		if (seat === SEAT.preparer) expect(t).toContain('You beat the difficulty');
		else expect(t).toContain(`${NAME[SEAT.preparer]} beat the difficulty`);
		expect(t).not.toContain(`${NAME[SEAT.standIn]} beat the difficulty`);
	});

	it('tells the stand-in whose assets the Messy break lands on, not "your"', () => {
		expect(make(SEAT.standIn)).toContain(`The target will break one of the preparer's assets.`);
		expect(make(SEAT.standIn)).not.toContain('one of your assets');
		expect(make(SEAT.preparer, { demand: false })).toContain('The target will break one of your assets.');
	});

	it.each(SEATS)('sends the targeted peer to the keep-assets winner, whoever is reading (seat %i)', (seat) => {
		const t = make(seat);
		expect(t).toContain(seat === SEAT.keeper ? 'transferred to you' : `transferred to ${NAME[SEAT.keeper]}`);
		expect(t).not.toContain(`transferred to ${NAME[SEAT.preparer]}`);
	});

	it.each(SEATS)('names the keep-assets winner, not the preparer, in the stakes while the roll is open (seat %i)', (seat) => {
		const t = make(seat, { rollActive: true, rollOutcome: null, activeRoll: null });
		expect(t).toContain(`On a make: ${NAME[SEAT.keeper]} takes Lord Vane.`);
		expect(t).not.toContain(`On a make: ${NAME[SEAT.preparer]} takes`);
	});

	it('still names the preparer when nobody holds keep-assets', () => {
		const t = make(SEAT.other, { demand: false, rollActive: true, rollOutcome: null, activeRoll: null });
		expect(t).toContain(`On a make: ${NAME[SEAT.preparer]} takes Lord Vane.`);
	});
});

describe('Propose Decree, the resource the law creates', () => {
	const enact = (seat: Seat, demand: Parameters<typeof withDemand>[1] | boolean) =>
		panel(ProposeDecreePanel, 'propose_decree', {
			propose_decree: {
				signatory_id: SEAT.other, signatory_player_ids: [SEAT.preparer, SEAT.other],
				debate_started: true, outcome: 'make', addendum_placed: true,
			},
		}, seat, { ...made('make'), demand });

	it('tells the stand-in who the resource is for, never "you"', () => {
		const t = enact(SEAT.standIn, {});
		expect(t).toContain(`Name the resource it creates for ${NAME[SEAT.keeper]}.`);
		expect(t).not.toContain('creates for you');
	});

	it('says "you" to the stand-in only when they also receive it', () => {
		expect(enact(SEAT.standIn, { keepAssets: SEAT.standIn })).toContain('Name the resource it creates for you.');
	});

	it('names the preparer, to a stand-in who does not hold keep-assets, when the preparer does', () => {
		expect(enact(SEAT.standIn, { keepAssets: SEAT.preparer }))
			.toContain(`Name the resource it creates for ${NAME[SEAT.preparer]}.`);
	});

	it.each([SEAT.preparer, SEAT.keeper, SEAT.other] as const)('shows no enactment form to a player who is not the stand-in (seat %i)', (seat) => {
		expect(enact(seat, {})).not.toContain('Name the resource');
	});
});

describe('Spread Propaganda, who picks', () => {
	const mar = (seat: Seat) =>
		panel(SpreadPropagandaPanel, 'spread_propaganda', { spread_propaganda: { pre_roll_done: true } }, seat, made('mar'));

	it.each(SEATS)('names the stand-in as the one who picks the preparer\'s mar, and says "you" only to them (seat %i)', (seat) => {
		const t = mar(seat);
		if (seat === SEAT.standIn) {
			expect(t).toContain('Pick options equal to');
		} else {
			expect(t).toContain(`${NAME[SEAT.standIn]} picks options equal to`);
			expect(t).not.toContain('Pick options equal to');
		}
		expect(t).not.toContain(`${NAME[SEAT.preparer]} picks options`);
	});
});

describe('Host Festivity, who drives the host\'s steps', () => {
	// The panel subscribes to window events, and only the destroy half runs on the server.
	beforeAll(() => vi.stubGlobal('window', { addEventListener: () => {}, removeEventListener: () => {} }));

	// The host has taken the one make they earned for hosting; the stand-in, not the host, winds the event down.
	const event = (seat: Seat, demand: boolean = true) =>
		panel(HostFestivityPanel, 'host_festivity', { festivity: { outcomes: { [SEAT.preparer]: 'host' } } },
			seat, { demand });

	it('gives the stand-in the host\'s controls and names the host as the owner of what they forfeit', () => {
		const t = event(SEAT.standIn);
		expect(t).toContain('End the event');
		expect(t).toContain(`${NAME[SEAT.preparer]}'s extra Makes`);
		expect(t).toContain('Ending now forfeits the host\'s 1 unclaimed Make');
	});

	it.each([SEAT.preparer, SEAT.keeper, SEAT.other] as const)('gives no one else the host\'s controls (seat %i)', (seat) => {
		const t = event(seat);
		expect(t).not.toContain('End the event');
		expect(t).not.toContain('extra Makes');
	});

	it('gives the host their own, in the second person, when nothing is demanded', () => {
		const t = event(SEAT.preparer, false);
		expect(t).toContain('Your extra Makes');
		expect(t).toContain('Ending now forfeits your 1 unclaimed Make');
	});
});

describe('Clandestinely Liaise, who receives the gift', () => {
	const plan = { id: PLAN_ID, plan_type: 'clandestinely_liaise', preparer_id: SEAT.preparer } as never;
	const cl = (extra: object = {}) => clStateOf({
		...(plan as object),
		resolution_data: JSON.stringify({ liaise: { partner_id: SEAT.other, phase: 'things_we_share', ...extra } }),
	} as never);
	const seatsFor = (seat: Seat, demand: Parameters<typeof withDemand>[1] | boolean = true) => {
		const ctx = ctxFor(plan as never, seat, { demand });
		return liaiseSeats(ctx, plan, cl());
	};

	it('is the keep-assets winner when the preparer\'s seat takes the gift, whoever fills that seat', () => {
		// The stand-in fills the preparer's seat; the gift goes to the keeper.
		expect(seatsFor(SEAT.standIn).giftRecipientID).toBe(SEAT.keeper);
		expect(seatsFor(SEAT.standIn, { keepAssets: SEAT.standIn }).giftRecipientID).toBe(SEAT.standIn);
	});

	it('is the preparer when nobody holds keep-assets', () => {
		expect(seatsFor(SEAT.preparer, false).giftRecipientID).toBe(SEAT.preparer);
	});

	it('is the partner for the partner\'s own take: only the preparer\'s gains are the demand\'s', () => {
		expect(seatsFor(SEAT.other).giftRecipientID).toBe(SEAT.other);
	});

	it('seats the stand-in, not the preparer, in the preparer\'s seat', () => {
		expect(seatsFor(SEAT.standIn).preparerSeatHolder).toBe(SEAT.standIn);
		expect(seatsFor(SEAT.standIn).standingIn).toBe(true);
		expect(seatsFor(SEAT.preparer).amLockedOut).toBe(true);
	});
});

describe('the demand overlay\'s banner', () => {
	const banner = (seat: Seat) => {
		const target = {
			id: PLAN_ID, plan_type: 'spread_propaganda', status: 'resolving', preparer_id: SEAT.preparer,
			resolution_data: '{}',
		};
		return textOf(render(TargetPlanDemandOverlay, {
			props: {
				plan: target as never, plans: [target, ...withDemand(PLAN_ID)] as never,
				players: PLAYERS as never, assets: [], currentPlayerID: seat,
			},
			context: new Map([[ACTIVE_ROLL_KEY, () => null]]),
		}).body);
	};

	it.each(SEATS)('names the stand-in as who acts and the keeper as who receives (seat %i)', (seat) => {
		const t = banner(seat);
		expect(t).toContain(seat === SEAT.standIn ? 'You will' : `${NAME[SEAT.standIn]} will`);
		expect(t).toContain(`go to ${NAME[SEAT.keeper]} instead`);
		expect(t).not.toContain(`go to ${NAME[SEAT.standIn]} instead`);
	});
});
