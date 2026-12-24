import { describe, expect, it } from 'vitest';
import { duelTakerID, planActors } from './shared';
import { SEAT, withDemand, type Seat } from './standInFixture';

// The keep_assets winner (the keeper) on a plan another plan sets in motion: a duel fought at
// a festivity. The server's cases are in
// handler/demand_keeper_integration_test.go; these mirror them so the two can't drift unseen.

const FESTIVITY = 20;
const DUEL = 21;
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
