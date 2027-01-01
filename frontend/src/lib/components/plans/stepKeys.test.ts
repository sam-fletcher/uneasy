import { describe, expect, it } from 'vitest';
import { warStepKey } from '#lib/war/warStep.js';
import { courtiersStep } from './courtiers/shared';
import { liaiseStep } from './liaise/shared';
import { propagandaStep } from './propaganda/shared';
import { seekScene, seekStep } from './seek/shared';

// A panel's error line is filed under these (#lib/plans/stepLine): the key has to change when the step in
// front does, and only then.

describe('courtiersStep', () => {
	const scene = {
		ftAccepted: null,
		ftAssetID: null,
		choicesDone: false,
		messyRequired: false,
		messyDone: false,
		ripostePending: false,
	};

	it('moves through each step', () => {
		expect([
			courtiersStep(scene, false),
			courtiersStep({ ...scene, ftAssetID: 7 }, false),
			courtiersStep(scene, true),
			courtiersStep({ ...scene, ftAccepted: false, choicesDone: true, messyRequired: true }, true),
			courtiersStep({ ...scene, ftAccepted: false, choicesDone: true, ripostePending: true }, true),
		]).toEqual(['offer', 'answer', 'pick', 'messy', 'riposte']);
	});
});

describe('seekStep', () => {
	const scene = {
		preRollDone: true,
		choicesDone: true,
		pendingQuestion: null,
		askVetoedTargetID: null,
		brRemaining: 0,
		rsRemaining: 0,
		dtRemaining: 2,
		aqRemaining: 1,
		marRemaining: 0,
	};

	it('moves with each thing done, and with a question put or vetoed', () => {
		const keys = [
			seekStep({ ...scene, preRollDone: false }),
			seekStep({ ...scene, choicesDone: false }),
			seekStep(scene),
			seekStep({ ...scene, dtRemaining: 1 }),
			seekStep({ ...scene, pendingQuestion: { target_id: 3, question: 'why?' } } as never),
			seekStep({ ...scene, askVetoedTargetID: 3 } as never),
		];
		expect(new Set(keys).size).toBe(keys.length);
	});
});

describe("seekScene's count of questions landed", () => {
	const asked = (seek_answers: object) => {
		const plan = { id: 9, preparer_id: 1, resolution_data: JSON.stringify({ seek_answers }) };
		const ctx = { assets: [], players: [], plans: [plan], currentPlayerID: 1, rollOutcome: null, activeRoll: null };
		return seekScene(ctx as never, plan as never, () => 0).done.ask;
	};
	const question = { target_id: 3, question: 'why?' };

	it('rises by one for each, out or answered, so one landing is never taken for two', () => {
		expect([
			asked({}),
			asked({ pending_question: question }),
			asked({ ask_question_done: 1 }),
			asked({ ask_question_done: 1, pending_question: question }),
		]).toEqual([0, 1, 1, 2]);
	});
});

describe('propagandaStep', () => {
	const scene = {
		preRollDone: true,
		choicesDone: true,
		artifactPending: false,
		givePeerDone: 0,
		breakSelfDone: 0,
	};

	it('moves with each thing done', () => {
		const keys = [
			propagandaStep({ ...scene, preRollDone: false }),
			propagandaStep({ ...scene, choicesDone: false }),
			propagandaStep({ ...scene, artifactPending: true }),
			propagandaStep(scene),
			propagandaStep({ ...scene, givePeerDone: 1 }),
			propagandaStep({ ...scene, breakSelfDone: 1 }),
		];
		expect(new Set(keys).size).toBe(keys.length);
	});
});

describe('liaiseStep', () => {
	it('moves with the phase and with the seat the viewer still owes', () => {
		const seats = { activeKeepSeat: 1, activeShareSeat: null };
		const keys = [
			liaiseStep({ phase: 'secrets_we_keep' }, seats),
			liaiseStep({ phase: 'secrets_we_keep' }, { ...seats, activeKeepSeat: 2 }),
			liaiseStep({ phase: 'things_we_share' }, seats),
		];
		expect(new Set(keys).size).toBe(keys.length);
	});
});

describe('warStepKey', () => {
	const me = 1;
	const war = {
		current_row: 4,
		participants: [{ player_id: me, side: 1 as const, joined_at_row: 1, surrendered_at_row: null }],
		battle_costs: [],
		open_claims: [],
		open_proposal: null,
		peace_barred: [],
	};
	const paid = (payer_id: number, row_number = 4) => ({ payer_id, row_number }) as never;
	const terms = (votes: { player_id: number; accepted: boolean }[]) => ({ id: 9, votes }) as never;

	it("stays through another player's payment, claim and vote, and an earlier row's payment of mine", () => {
		const key = warStepKey(war, me);
		expect(warStepKey({ ...war, battle_costs: [paid(2), paid(me, 3)] }, me)).toBe(key);
		expect(warStepKey({ ...war, open_claims: [{ id: 5, surrendered_id: 3, claimant_id: 2 }] }, me)).toBe(key);
		expect(warStepKey({ ...war, open_proposal: terms([{ player_id: 2, accepted: true }]) }, me)).toBe(
			warStepKey({ ...war, open_proposal: terms([]) }, me),
		);
	});

	it('moves when this player pays, votes, claims or surrenders, and when terms open', () => {
		const keys = [
			warStepKey(null, me),
			warStepKey(war, me),
			warStepKey({ ...war, battle_costs: [paid(me)] }, me),
			warStepKey({ ...war, open_claims: [{ id: 5, surrendered_id: 2, claimant_id: me }] }, me),
			warStepKey({ ...war, open_proposal: terms([]) }, me),
			warStepKey({ ...war, open_proposal: terms([{ player_id: me, accepted: false }]) }, me),
			warStepKey({ ...war, participants: [{ ...war.participants[0]!, surrendered_at_row: 4 as never }] }, me),
			warStepKey({ ...war, participants: [] }, me),
		];
		expect(new Set(keys).size).toBe(keys.length);
		expect(keys).not.toContain('');
	});
});
