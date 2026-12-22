import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import DemandLine from './DemandLine.svelte';
import { demandLineFacts } from './demandLine';
import { textOf as text } from '../standInFixture';

// The demand as one finished line (docs/decisions/screen-anatomy/a-demand-on-someone-elses-plan.md):
// the four draws in the open list's order, what does nothing here as N/A, and the shut sentence
// joining the Make Demands winner's draws with "and". A record, so third person on every screen.

const RAVI = 1; // the plan's preparer
const SOL = 2; // the Make Demands winner
const players = [
	{ id: RAVI, display_name: 'ravi', seat_order: 1, token_color: null },
	{ id: SOL, display_name: 'sol', seat_order: 2, token_color: null },
] as never;

type Holders = { steps: number; assets: number; leverage: number; target: number };

function fixture(planType: string, h: Holders) {
	const plan = { id: 10, plan_type: planType, status: 'resolving', preparer_id: RAVI, resolution_data: '{}' };
	const demand = {
		id: 11,
		plan_type: 'make_demands',
		status: 'resolved',
		result: 'make',
		preparer_id: SOL,
		targeted_plan_id: 10,
		resolution_data: JSON.stringify({
			make_demands: {
				draft_choices: [
					{ option: 'perform_steps', player_id: h.steps },
					{ option: 'keep_assets', player_id: h.assets },
					{ option: 'control_leverage', player_id: h.leverage },
					{ option: 'keep_or_change_target', player_id: h.target },
				],
			},
		}),
	};
	return { plan, plans: [plan, demand] };
}
const shut = (planType: string, h: Holders) => {
	const { plan, plans } = fixture(planType, h);
	return text(render(DemandLine, { props: { plan: plan as never, plans: plans as never, players } }).body);
};

describe('the demand line, shut', () => {
	// Spread Rumors: every draw does something (it rolls, awards assets, and can be re-aimed).
	it.each([
		[{ steps: SOL, assets: RAVI, leverage: RAVI, target: RAVI }, "sol's demand: sol makes ravi's choices"],
		[
			{ steps: SOL, assets: SOL, leverage: RAVI, target: RAVI },
			"sol's demand: sol makes ravi's choices and keeps the assets",
		],
		[{ steps: RAVI, assets: SOL, leverage: RAVI, target: RAVI }, "sol's demand: sol keeps the assets"],
		[{ steps: RAVI, assets: RAVI, leverage: SOL, target: RAVI }, "sol's demand: sol sets ravi's leverage"],
		[{ steps: RAVI, assets: RAVI, leverage: RAVI, target: SOL }, "sol's demand: sol chooses the target"],
		// a pair the board did not draw follows the same rule: the open list's order, joined with "and"
		[
			{ steps: SOL, assets: RAVI, leverage: SOL, target: RAVI },
			"sol's demand: sol makes ravi's choices and sets ravi's leverage",
		],
		[
			{ steps: RAVI, assets: RAVI, leverage: SOL, target: SOL },
			"sol's demand: sol sets ravi's leverage and chooses the target",
		],
	])('says who drew what: %j', (h, words) => {
		expect(shut('spread_rumors', h)).toContain(words);
	});

	it('leaves out a draw that does nothing on this plan, and says so when nothing is left', () => {
		// Seek Answers gives its preparer no assets: the assets draw is N/A.
		expect(shut('seek_answers', { steps: SOL, assets: SOL, leverage: RAVI, target: RAVI })).toContain(
			"sol's demand: sol makes ravi's choices",
		);
		expect(shut('seek_answers', { steps: SOL, assets: SOL, leverage: RAVI, target: RAVI })).not.toContain(
			'keeps the assets',
		);
		expect(shut('seek_answers', { steps: RAVI, assets: SOL, leverage: RAVI, target: RAVI })).toContain(
			"sol's demand: nothing changes here",
		);
	});

	it('never says "you": it is a record, the same on every screen', () => {
		expect(shut('spread_rumors', { steps: SOL, assets: SOL, leverage: RAVI, target: RAVI })).not.toMatch(/\byou/i);
	});

	it('is nothing without a demand, or before the draft is finished', () => {
		const { plan } = fixture('spread_rumors', { steps: SOL, assets: SOL, leverage: RAVI, target: RAVI });
		expect(demandLineFacts(plan as never, [plan] as never)).toBeNull();
	});
});

describe('the demand line, open', () => {
	it('lists the four draws in order with their holders, and N/A for one that does nothing here', () => {
		const { plan, plans } = fixture('seek_answers', { steps: SOL, assets: SOL, leverage: RAVI, target: RAVI });
		const rows = demandLineFacts(plan as never, plans as never)!.rows;
		expect(rows.map((r) => [r.label, r.holderID, r.na])).toEqual([
			['Choices after the roll', SOL, false],
			['Keeps the assets', SOL, true],
			['Leverage on the roll', RAVI, false],
			['The target', RAVI, true],
		]);
	});
});
