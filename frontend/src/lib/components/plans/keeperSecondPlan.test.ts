import { describe, expect, it } from 'vitest';
import { duelTakerID, planActors } from './shared';
import { SEAT, withDemand, type Seat } from './standInFixture';

// The keep_assets winner (the keeper) on the two plans another plan sets in motion: a duel fought at
// a festivity and a delayed newcomer. The server's cases are in
// handler/demand_keeper_integration_test.go; these mirror them so the two can't drift unseen.

const FESTIVITY = 20;
const DUEL = 21;
const INTRODUCTION = 30;
const ARRIVAL = 31;
const host = SEAT.preparer;
const guest = SEAT.other;

const festivity = {
	id: FESTIVITY,
	plan_type: 'host_festivity',
	status: 'resolving',
	preparer_id: host,
	resolution_data: JSON.stringify({ festivity: { pending_duel_plan_id: DUEL } }),
};
const duel = (preparer_id: Seat, target_player_id: Seat) => ({
	id: DUEL,
	plan_type: 'propose_duel',
	status: 'resolving',
	preparer_id,
	target_player_id,
});
const introduction = { id: INTRODUCTION, plan_type: 'make_introductions', status: 'resolved', preparer_id: host };
const arrival = {
	id: ARRIVAL,
	plan_type: 'make_introductions',
	status: 'resolving',
	preparer_id: host,
	resolution_data: JSON.stringify({ make_introductions: { delayed_arrival: true, original_plan_id: INTRODUCTION } }),
};

/** Who takes the stakes, with `demands` on the table. */
const taker = (d: ReturnType<typeof duel>, outcome: 'make' | 'mar', demands: object[] = [], extra = [festivity]) =>
	duelTakerID(d as never, [d, ...extra, ...demands] as never, outcome);

const onFestivity = withDemand(FESTIVITY);
const hostKeeps = withDemand(FESTIVITY, { keepAssets: SEAT.preparer });

describe('a duel at a festivity', () => {
	it('is no longer one once the festivity has resolved', () => {
		const over = [{ ...festivity, status: 'resolved' }];
		expect(taker(duel(guest, host), 'mar', onFestivity, over)).toBe(host);
	});

	it.each([
		['the host challenged and won', duel(host, guest), 'make' as const],
		['a guest challenged the host and lost', duel(guest, host), 'mar' as const],
	])('%s: the festivity’s keeper takes the stakes', (_, d, outcome) => {
		expect(taker(d, outcome, onFestivity)).toBe(SEAT.keeper);
		expect(taker(d, outcome)).toBe(host);
		expect(taker(d, outcome, hostKeeps)).toBe(host);
	});

	it.each([
		['the guest challenged and won', duel(guest, host), 'make' as const, guest],
		['the host challenged and lost', duel(host, guest), 'mar' as const, guest],
	])('%s: the guest’s winnings never move', (_, d, outcome, winner) => {
		expect(taker(d, outcome, onFestivity)).toBe(winner);
	});

	it('sends the host’s gain to the keeper through planActors too, and leaves the decider alone', () => {
		const d = duel(host, guest);
		expect(planActors(d as never, [d, festivity, ...onFestivity] as never)).toEqual({
			deciderID: host,
			recipientID: SEAT.keeper,
		});
	});

	it('is an ordinary duel once no festivity is paused on it: a mar stays with the opponent', () => {
		const d = duel(guest, host);
		expect(taker(d, 'mar', onFestivity, [{ ...festivity, resolution_data: '{}' }])).toBe(host);
		expect(taker(d, 'mar', withDemand(DUEL), [])).toBe(host);
		expect(taker(d, 'make', withDemand(DUEL), [])).toBe(SEAT.keeper);
	});
});

describe('a delayed newcomer', () => {
	const recipient = (demands: object[]) =>
		planActors(arrival as never, [introduction, arrival, ...demands] as never).recipientID;

	it('joins the keeper of the demand on the introduction', () => {
		expect(recipient(withDemand(INTRODUCTION))).toBe(SEAT.keeper);
	});

	it('joins the preparer with no demand, one that was not made, or the preparer as keeper', () => {
		expect(recipient([])).toBe(host);
		expect(recipient(withDemand(INTRODUCTION).map((d) => ({ ...d, result: 'mar' })))).toBe(host);
		expect(recipient(withDemand(INTRODUCTION).map((d) => ({ ...d, status: 'cancelled' })))).toBe(host);
		expect(recipient(withDemand(INTRODUCTION, { keepAssets: SEAT.preparer }))).toBe(host);
	});

	it('stays with the preparer when the arrival’s own demand says so, whoever kept the introduction', () => {
		const own = withDemand(ARRIVAL, { keepAssets: SEAT.preparer });
		expect(recipient([...withDemand(INTRODUCTION), ...own])).toBe(host);
	});

	it('is decided by a demand on the arrival itself when there is one', () => {
		const own = withDemand(ARRIVAL, { keepAssets: SEAT.standIn });
		expect(recipient([...withDemand(INTRODUCTION), ...own])).toBe(SEAT.standIn);
		const ownMarred = own.map((d) => ({ ...d, result: 'mar' }));
		expect(recipient([...withDemand(INTRODUCTION), ...ownMarred])).toBe(SEAT.keeper);
	});

	it('leaves the decider with the arrival’s own demand only', () => {
		const actors = planActors(arrival as never, [introduction, arrival, ...withDemand(INTRODUCTION)] as never);
		expect(actors.deciderID).toBe(host);
	});
});
