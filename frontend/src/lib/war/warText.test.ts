import { describe, expect, it } from 'vitest';
import type { Plan, Player, WarStateResponse } from '#lib/api/index.js';
import {
	joinChoices,
	joinClosedLine,
	joinOpponents,
	joinPaymentsClash,
	draftIsOnTheTable,
	nameList,
	sideLeader,
	sideLeaderSlot,
	stillToPay,
	warLede,
	warLeaders,
	warName,
	warStatusWord,
} from './warText';

// The war band and the war's panel say the same few things in many places, so
// the wording lives in warText.ts and is pinned here.

const players = [
	{ id: 1, display_name: 'otto' },
	{ id: 2, display_name: 'Wren' },
	{ id: 3, display_name: 'Mira' },
	{ id: 4, display_name: 'Ash' },
] as Player[];

const plan = (over: Partial<Plan> = {}, enemies: number[] = [2]) =>
	({
		id: 9,
		plan_type: 'make_war',
		preparer_id: 1,
		status: 'resolved',
		row_number: 4,
		resolution_data: JSON.stringify({ make_war: { enemy_player_ids: enemies } }),
		...over,
	}) as Plan;

const part = (player_id: number, side: 1 | 2, over: Record<string, unknown> = {}) => ({
	player_id,
	side,
	joined_at_row: 1,
	surrendered_at_row: null,
	...over,
});
const war = (participants: ReturnType<typeof part>[], over: Partial<WarStateResponse> = {}) =>
	({
		war_id: 1,
		origin_plan_id: 9,
		status: 'active',
		started_at_row: 4,
		ended_at_row: null,
		end_reason: null,
		current_row: 5,
		participants,
		battle_costs: [],
		outstanding_costs: [],
		waits_on_older_war: false,
		open_proposal: null,
		peace_barred: [],
		open_claims: [],
		join_open: true,
		next_join_row: 6,
		...over,
	}) as unknown as WarStateResponse;

describe('a war is named for its declarer and the first player they named', () => {
	it('"otto’s war on Wren"', () => {
		expect(warName(plan(), players)).toBe('otto’s war on Wren');
	});

	it('adds "and others" only when the declarer named more than one', () => {
		expect(warName(plan({}, [2, 3]), players)).toBe('otto’s war on Wren and others');
		expect(warName(plan({}, [2]), players)).not.toContain('others');
	});

	it('names the FIRST player named, whatever the seat order', () => {
		expect(warName(plan({}, [3, 2]), players)).toBe('otto’s war on Mira and others');
	});

	it('still reads when the plan does not say who was named', () => {
		expect(warName(plan({ resolution_data: null }), players)).toBe('otto’s war');
	});
});

describe('the sides are named after their leaders', () => {
	it('side 1 is the declarer and side 2 the first enemy', () => {
		const l = warLeaders(plan(), players);
		expect(sideLeader(1, l)).toBe('otto');
		expect(sideLeader(2, l)).toBe('Wren');
	});

	it('as slots for a panel that draws the names: {p<id>}, or plain words when no enemy was named', () => {
		expect(sideLeaderSlot(1, plan())).toBe('{p1}');
		expect(sideLeaderSlot(2, plan())).toBe('{p2}');
		expect(sideLeaderSlot(2, plan({ resolution_data: null }))).toBe('the enemy');
	});
});

describe('where the war stands', () => {
	it('a pending plan is planned and a resolved one is under way', () => {
		expect(warStatusWord(plan({ status: 'pending' }))).toBe('planned');
		expect(warStatusWord(plan({ status: 'resolved' }))).toBe('under way');
		expect(warStatusWord(plan({ status: 'resolving' }))).toBe('under way');
	});

	it('the lede says when it began, or when it is planned for, and what being in it costs', () => {
		expect(warLede(plan(), war([]))).toBe(
			'Under way since row 4. Everyone in it pays the cost of battle each time the record advances.',
		);
		expect(warLede(plan({ status: 'pending', row_number: 7 }), war([]))).toBe(
			'Planned for row 7. Once it begins, everyone in it pays the cost of battle each time the record advances.',
		);
		// It began on its plan's row, not on the row it was declared (the war record's).
		expect(warLede(plan({ row_number: 6 }), war([], { started_at_row: 2 }))).toMatch(/^Under way since row 6\./);
		// Before the war state arrives the lede still says something true.
		expect(warLede(plan(), null)).toMatch(/^Under way since row 4\./);
		expect(warLede(plan({ row_number: null }), null)).toMatch(/^Under way\. /);
	});
});

describe('the cost of joining', () => {
	it('is a payment against every opposing participant who has not surrendered', () => {
		const w = war([part(1, 1), part(2, 2), part(3, 2, { surrendered_at_row: 5 }), part(4, 2)]);
		expect(joinOpponents(w, 1)).toEqual([2, 4]);
		// From side 2, the opponents are side 1's.
		expect(joinOpponents(w, 2)).toEqual([1]);
	});

	it('lists names in words', () => {
		expect(nameList(['Wren'])).toBe('Wren');
		expect(nameList(['Wren', 'Mira'])).toBe('Wren and Mira');
		expect(nameList(['Wren', 'Mira', 'Ash'])).toBe('Wren, Mira and Ash');
	});
});

describe('the line when a war under way cannot be joined now', () => {
	it('names the row, from the server, and what joining then costs', () => {
		expect(joinClosedLine(war([part(1, 1), part(2, 2)], { join_open: false, next_join_row: 6 }))).toBe(
			'You can join at the start of row 6, when the cost of battle is next paid. ' +
				'Joining then is that row’s cost: one payment against each opponent.',
		);
	});

	it('says the step is shut for the moment when something comes first in a row that still owes', () => {
		const line = joinClosedLine(war([part(1, 1), part(2, 2)], { join_open: false, next_join_row: 5, current_row: 5 }));
		expect(line).toContain('once what comes first this row is settled');
		expect(line).not.toContain('start of row');
	});

	it('says the spoils are taken first, ahead of an older war’s payments', () => {
		const shut = { join_open: false, next_join_row: 5, current_row: 5, waits_on_older_war: true };
		expect(joinClosedLine(war([part(1, 1), part(2, 2)], shut), true)).toContain(
			'You can join once the spoils of war are taken',
		);
		// A war that owes nothing this row is joined on a later one, spoils or no.
		const later = { join_open: false, next_join_row: 6, current_row: 5 };
		expect(joinClosedLine(war([part(1, 1), part(2, 2)], later), true)).toContain('start of row 6');
	});

	it('says the older war is settled first when this war waits on it this row', () => {
		const waiting = { join_open: false, next_join_row: 5, current_row: 5, waits_on_older_war: true };
		expect(joinClosedLine(war([part(1, 1), part(2, 2)], waiting))).toBe(
			'You can join once the older war is settled for this row. ' +
				'Joining then is that row’s cost: one payment against each opponent.',
		);
	});

	it('says so when the record has no later row', () => {
		const line = joinClosedLine(war([part(1, 1), part(2, 2)], { join_open: false, next_join_row: null }));
		expect(line).toContain('can’t be joined any more');
		expect(line).not.toContain('start of row');
	});
});

describe('payments that ask for the same thing twice', () => {
	const brk = (opponent_id: number, marginalia_id: number) =>
		({ kind: 'battle', opponent_id, choice: 'break_asset', marginalia_id, surrender: false }) as const;
	const lev = (opponent_id: number, asset_id_1: number, asset_id_2: number) =>
		({ kind: 'battle', opponent_id, choice: 'leverage_two', asset_id_1, asset_id_2, surrender: false }) as const;

	it('clash on one note torn for two opponents, or one asset leveraged for two', () => {
		expect(joinPaymentsClash([brk(2, 7), brk(3, 7)])).toBe(true);
		expect(joinPaymentsClash([lev(2, 1, 2), lev(3, 2, 3)])).toBe(true);
	});

	it('do not clash when each is its own', () => {
		expect(joinPaymentsClash([brk(2, 7), brk(3, 8)])).toBe(false);
		expect(joinPaymentsClash([lev(2, 1, 2), lev(3, 3, 4), brk(4, 7)])).toBe(false);
		expect(joinPaymentsClash([brk(2, 7), null])).toBe(false);
	});
});

describe('the three choices a bystander has', () => {
	const w = war([part(1, 1), part(2, 2)]);

	it('are named after the leaders (as slots the panel draws in their colours), with a button that names the commitment', () => {
		const c = joinChoices(w, plan(), true);
		expect(c.map((x) => x.label)).toEqual(['Join {p1}', 'Join {p2}', 'Stay out']);
		expect(c.map((x) => x.button)).toEqual(['Join {p1}’s side', 'Join {p2}’s side', 'Stay out']);
		expect(c.map((x) => x.side)).toEqual([1, 2, null]);
	});

	it('never say "Side 1" or "Side 2"', () => {
		for (const x of joinChoices(w, plan(), true)) {
			expect(`${x.label} ${x.button} ${x.cost}`).not.toMatch(/Side \d/);
		}
	});

	it('price joining as this row’s cost against the opponents already in, per side, once the war has begun', () => {
		const [join1, join2] = joinChoices(w, plan(), true);
		expect(join1.cost).toContain('Joining now is this row’s cost of battle, paid against each opponent: now {p2}.');
		expect(join2.cost).toContain('now {p1}.');
		for (const x of [join1, join2]) expect(x.cost).toContain('pay the cost of battle each time the record advances');
	});

	it('name every opponent when there are several, and skip one who has surrendered', () => {
		const many = war([part(1, 1), part(2, 2), part(3, 2), part(4, 2, { surrendered_at_row: 5 })]);
		expect(joinChoices(many, plan(), true)[0].cost).toContain('now {p2} and {p3}.');
	});

	it('say joining is free while the delay is still being voted', () => {
		const [join1] = joinChoices(w, plan({ row_number: null }), false);
		expect(join1.cost).toContain('free while the war’s delay is still being voted');
		expect(join1.cost).not.toContain('cost of battle, paid');
		// ...and once the vote has closed, a war that is only planned already charges.
		const [planned] = joinChoices(w, plan({ status: 'pending', row_number: 7 }), true);
		expect(planned.cost).toContain('this row’s cost of battle');
		expect(planned.cost).not.toContain('free');
	});

	it('say staying out is only a note, and that the war can still be joined', () => {
		const stay = joinChoices(w, plan(), true)[2];
		expect(stay.cost).toBe(
			'Staying out tells the table you won’t join. You can still join later, while the war lasts.',
		);
	});
});

describe('peace terms that made it to the table', () => {
	const proposal = { id: 4, proposer_id: 1, terms: 'Old borders.' } as WarStateResponse['open_proposal'];

	it('are spent when the viewer proposed those words, answered or not', () => {
		expect(draftIsOnTheTable(proposal, 1, 'Old borders.')).toBe(true);
		expect(draftIsOnTheTable(proposal, 1, ' Old borders.\n')).toBe(true);
	});

	it('are kept for anyone else, other words, or no proposal', () => {
		expect(draftIsOnTheTable(proposal, 2, 'Old borders.')).toBe(false);
		expect(draftIsOnTheTable(proposal, 1, 'New borders.')).toBe(false);
		expect(draftIsOnTheTable(null, 1, 'Old borders.')).toBe(false);
	});
});

describe('stillToPay', () => {
	it('gives each payer one line with every opponent owed, in the order they pay', () => {
		expect(
			stillToPay([
				{ payer_id: 2, opponent_id: 1 },
				{ payer_id: 1, opponent_id: 2 },
				{ payer_id: 2, opponent_id: 3 },
			]),
		).toEqual([
			{ payer_id: 2, opponent_ids: [1, 3] },
			{ payer_id: 1, opponent_ids: [2] },
		]);
	});
});
