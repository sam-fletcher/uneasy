import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import RetargetForm from './RetargetForm.svelte';
import { NAME, PLAYERS, SEAT, screenOf, textOf } from '../standInFixture';

// The keep-or-change winner's re-aim list is judged from the PREPARER's seat (owner, 2026-12-19,
// design principle 9, "Who a step may be aimed at"): the winner may name themselves, and the
// preparer is offered only where the preparer could aim the plan at themselves. The server's
// ValidatePreparation (mdJudgeAim) is the authority; this is the page offering what it accepts.
// (A server render runs no effects, so the asset picker, which opens on a pick, is not drawn here.)

const peer = (id: number, name: string, owner: number) => ({
	id,
	name,
	owner_id: owner,
	asset_type: 'peer',
	is_destroyed: false,
	marginalia: [],
	secret_count: 0,
});
const assets = [
	peer(1, 'Preparer Peer', SEAT.preparer),
	peer(2, 'Winner Peer', SEAT.standIn),
	peer(4, 'Other Peer', SEAT.other),
];

function draw(planType: string, copy = false) {
	const plan = {
		id: 30,
		plan_type: planType,
		status: 'pending',
		preparer_id: SEAT.preparer,
		target_player_id: SEAT.other,
		target_asset_id: null,
		resolution_data: '{}',
	};
	const scene = {
		winners: { keep_or_change_target: SEAT.standIn },
		retargetFinalized: false,
		retargetHoldsRoll: false,
		retargetHoldsPlan: false,
		targetRolls: false,
	};
	return textOf(
		render(RetargetForm, {
			context: screenOf(SEAT.standIn, copy),
			props: {
				plan: plan as never,
				players: PLAYERS as never,
				assets: assets as never,
				scene: scene as never,
				onPlansChanged: () => {},
			},
		}).body,
	);
}

describe('the re-aim list: who the winner may aim a plan at', () => {
	it.each(['exchange_courtiers', 'propose_duel', 'clandestinely_liaise'])(
		'offers the winner themselves and never the preparer on %s',
		(planType) => {
			const t = draw(planType);
			expect(t).toContain(NAME[SEAT.standIn]);
			expect(t).toContain(NAME[SEAT.other]);
			expect(t).not.toContain(NAME[SEAT.preparer]);
		},
	);

	it('offers the preparer on Spread Rumors, whose aim is an asset the preparer may aim at their own', () => {
		expect(draw('spread_rumors')).toContain(NAME[SEAT.preparer]);
	});
});

// With nothing held, the line ends on who chooses: the winner on their own screen, and by name in a
// watcher's copy of it (design principle 10).
describe('the re-aim note with nothing held', () => {
	const note = (copy: boolean) => draw('propose_duel', copy).replace(/\s+/g, ' ');

	it('says "you choose" to the winner', () => {
		expect(note(false)).toContain('the table needs to hear which you choose.');
	});

	it('names the winner in a copy', () => {
		expect(note(true)).toContain(`the table needs to hear which ${NAME[SEAT.standIn]} chooses.`);
	});
});
