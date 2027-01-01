import { describe, expect, it } from 'vitest';
import type { PlanType, RowState, WarStateResponse } from '#lib/api/index.js';
import { stepReads } from './stepReadAhead.js';

const vote = (planID: number, type?: PlanType): RowState => ({
	kind: 'await_delay_reveal',
	plan_id: planID,
	vote_plan_type: type,
});
const scene: RowState = { kind: 'scene_setting' };
const cost: RowState = { kind: 'await_battle_cost', war_id: 4 };
const owing = { war_id: 4, status: 'active', outstanding_costs: [{}], open_claims: [] } as unknown as WarStateResponse;
const warFrame = [{ type: 'war.payment_made', payload: {} }];

describe('stepReads', () => {
	// `shown` is all the page knows here: a tab that was away has no plan of the vote's, and no frame.
	it('reads for a vote as it opens, from the type in the row state', () => {
		expect(stepReads(vote(9, 'make_war'), scene, undefined, [])).toEqual({ panel: 'make_war', wars: true });
		expect(stepReads(vote(9, 'clandestinely_liaise'), scene, undefined, [])).toEqual({
			panel: 'clandestinely_liaise',
			wars: false,
		});
		expect(stepReads(vote(9, 'make_war'), null, undefined, [])).not.toBeNull();
	});

	it('reads nothing for a vote already on screen, and reads for another plan’s', () => {
		expect(stepReads(vote(9, 'make_war'), vote(9, 'make_war'), undefined, [])).toBeNull();
		expect(stepReads(vote(10, 'make_war'), vote(9, 'make_war'), undefined, [])).not.toBeNull();
	});

	it('reads nothing for a vote whose row state gives no type, rather than guessing a war', () => {
		expect(stepReads(vote(9), scene, undefined, [])).toBeNull();
	});

	it('reads the wars for a war’s hold on a resync, or when a frame changes a war or the list lacks it', () => {
		expect(stepReads(cost, cost, undefined, [owing])).toEqual({ panel: 'make_war', wars: true });
		expect(stepReads(cost, cost, warFrame, [owing])).toEqual({ panel: 'make_war', wars: true });
		expect(stepReads(cost, scene, [], [])).toEqual({ panel: 'make_war', wars: true });
		expect(stepReads(cost, cost, [], [owing])).toEqual({ panel: 'make_war', wars: false });
	});

	it('reads nothing for any other step', () => {
		expect(stepReads(scene, vote(9, 'make_war'), undefined, [])).toBeNull();
	});
});
