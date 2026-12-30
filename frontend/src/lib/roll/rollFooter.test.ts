import { describe, expect, it } from 'vitest';
import { aidCommitWouldUnready, canAddDice, rollCopyOf, rollRosterStatus } from './rollFooter';
import { stepHeading } from '#lib/table/stepHeading.js';
import type { Asset, BankedDie, DiceRoll, RollParticipant } from '#lib/api/index.js';

// Who watches a copy of a plan roll, and what the roll's list says of a player with nothing to add
// (DECISIONS, Screen anatomy, "Done, but you can still change it"; RULINGS, Dice rolls).

const ACTOR = 1,
	OTTO = 2,
	PIA = 3,
	QUIN = 4;
const players = [ACTOR, OTTO, PIA, QUIN].map((id) => ({ id, display_name: `p${id}` })) as never;
const roll = (over: Partial<DiceRoll> = {}) =>
	({ id: 9, is_shake_up: false, stage: 'leverage', actor_id: ACTOR, ...over }) as DiceRoll;
const part = (player_id: number, is_ready: boolean, intent: RollParticipant['intent'] = null) =>
	({ roll_id: 9, player_id, is_ready, intent }) as RollParticipant;
const asset = (id: number, owner_id: number, over: Partial<Asset> = {}) =>
	({ id, owner_id, is_leveraged: false, is_destroyed: false, ...over }) as Asset;
const banked = (used_at: string | null = null) => ({ id: 1, player_id: QUIN, used_at }) as BankedDie;

/** The heading a viewer gets for a row waiting on `acting` (the real stepHeading, so `copyOf` is the
 *  who-line's first waitee, as in the app). */
const headingFor = (viewer: number, acting: number[]) =>
	stepHeading(
		{
			waitees: acting.map((playerID) => ({ kind: 'player' as const, playerID })),
			stepLabel: 'aid or interfere',
		} as never,
		viewer,
		players,
	);

describe('canAddDice', () => {
	it('is true with an unleveraged asset, false when all are leveraged or destroyed', () => {
		expect(canAddDice(QUIN, [asset(1, QUIN)], null)).toBe(true);
		expect(
			canAddDice(QUIN, [asset(1, QUIN, { is_leveraged: true }), asset(2, QUIN, { is_destroyed: true })], null),
		).toBe(false);
		expect(canAddDice(QUIN, [asset(1, PIA)], null)).toBe(false);
	});
	it("counts an unspent banked die only when the caller holds it (the viewer's own)", () => {
		expect(canAddDice(QUIN, [], [banked()])).toBe(true);
		expect(canAddDice(QUIN, [], [banked('2026-12-04')])).toBe(false);
		expect(canAddDice(QUIN, [], null)).toBe(false);
	});
});

describe('rollCopyOf: whose screen a plan roll draws as a copy', () => {
	const spent = [asset(1, QUIN, { is_leveraged: true })]; // quin has nothing left
	const args = (over: Partial<Parameters<typeof rollCopyOf>[0]> = {}) => ({
		roll: roll(),
		rowKind: 'await_dice_roll',
		heading: headingFor(QUIN, [OTTO, PIA]),
		participants: [part(ACTOR, true), part(OTTO, false), part(PIA, false), part(QUIN, true, 'interfere')],
		viewerID: QUIN,
		assets: spent,
		bankedDice: [],
		...over,
	});

	it('is the first waitee, for a participant readied with no dice left', () => {
		expect(rollCopyOf(args())).toBe(OTTO);
	});

	it('moves to the next waitee, live, when the first readies', () => {
		const next = args({
			heading: headingFor(QUIN, [PIA]),
			participants: [part(ACTOR, true), part(OTTO, true), part(PIA, false), part(QUIN, true, 'interfere')],
		});
		expect(rollCopyOf(next)).toBe(PIA);
	});

	it('has no exemption for the actor: the roller readied with nothing left watches a copy too', () => {
		expect(
			rollCopyOf(
				args({
					viewerID: ACTOR,
					heading: headingFor(ACTOR, [OTTO]),
					assets: [asset(2, ACTOR, { is_leveraged: true })],
				}),
			),
		).toBe(OTTO);
	});

	it('is null for a player readied WITH dice left: they keep their own screen, and the green button', () => {
		expect(rollCopyOf(args({ assets: [asset(1, QUIN)] }))).toBeNull();
	});

	it('is null for a player not readied, however empty their hand: the roll still waits on them', () => {
		expect(
			rollCopyOf(
				args({
					viewerID: OTTO,
					heading: headingFor(OTTO, [OTTO]),
					participants: [part(ACTOR, true), part(OTTO, false), part(QUIN, true)],
					assets: [],
				}),
			),
		).toBeNull();
	});

	it('is null for a bystander who is no participant', () => {
		expect(rollCopyOf(args({ viewerID: 9, heading: headingFor(9, [OTTO]) }))).toBeNull();
	});

	it("counts the viewer's own banked die as dice left", () => {
		expect(rollCopyOf(args({ bankedDice: [banked()] }))).toBeNull();
	});

	it('is null outside the open leverage stage of a plan roll on an await_dice_roll row', () => {
		expect(rollCopyOf(args({ roll: roll({ stage: 'voting' }) }))).toBeNull();
		expect(rollCopyOf(args({ roll: roll({ is_shake_up: true }) }))).toBeNull(); // ShakeUpView's own copy
		expect(rollCopyOf(args({ rowKind: 'plan_resolving' }))).toBeNull();
		expect(rollCopyOf(args({ roll: null }))).toBeNull();
	});

	it('is null when no heading is drawn for the roll, or when it waits on no player', () => {
		expect(rollCopyOf(args({ heading: null }))).toBeNull();
		expect(rollCopyOf(args({ heading: headingFor(QUIN, []) }))).toBeNull();
	});

	it('is null once every participant is ready: nothing waits on anyone, so each keeps their own screen', () => {
		const everyone = args({
			participants: [part(ACTOR, true), part(OTTO, true), part(PIA, true), part(QUIN, true, 'interfere')],
		});
		expect(rollCopyOf(everyone)).toBeNull();
		// even with a stale heading still naming someone to copy
		expect(rollCopyOf({ ...everyone, heading: headingFor(QUIN, [OTTO]) })).toBeNull();
	});

	it('never copies a player who is not in the roll', () => {
		expect(rollCopyOf(args({ participants: [part(ACTOR, true), part(QUIN, true, 'interfere')] }))).toBeNull();
	});
});

describe('rollRosterStatus', () => {
	const none: Asset[] = [asset(1, OTTO, { is_leveraged: true })];
	it('words each case', () => {
		expect(rollRosterStatus(part(OTTO, true, 'interfere'), ACTOR, none, null, null)).toBe('interfere · no dice left');
		expect(rollRosterStatus(part(OTTO, true, 'aid'), ACTOR, none, null, null)).toBe('aid · no dice left');
		expect(rollRosterStatus(part(OTTO, true), ACTOR, none, null, null)).toBe('no dice left');
		expect(rollRosterStatus(part(OTTO, false), ACTOR, none, null, null)).toBe('choosing…');
		expect(rollRosterStatus(part(OTTO, false, 'aid'), ACTOR, none, null, null)).toBe('aid');
		expect(rollRosterStatus(part(ACTOR, false), ACTOR, none, null, null)).toBe('actor');
		expect(rollRosterStatus(part(ACTOR, true), ACTOR, [], null, null)).toBe('actor · no dice left');
	});
	it('a passer who still holds an asset is not "no dice left"', () => {
		expect(rollRosterStatus(part(OTTO, true), ACTOR, [asset(1, OTTO)], null, null)).toBe('passed');
	});
	it('reads banked dice only for the player they belong to', () => {
		const mine = [banked()];
		expect(rollRosterStatus(part(QUIN, true, 'aid'), ACTOR, [], mine, QUIN)).toBe('aid');
		expect(rollRosterStatus(part(OTTO, true, 'aid'), ACTOR, [], mine, QUIN)).toBe('aid · no dice left');
	});
});

describe('aidCommitWouldUnready', () => {
	const room = (...ps: RollParticipant[]) => ps;
	it('is true for a readied interferer who could still commit', () => {
		expect(
			aidCommitWouldUnready(room(part(ACTOR, false), part(OTTO, true, 'interfere')), ACTOR, [asset(1, OTTO)]),
		).toBe(true);
	});
	it('is false for one who has nothing left, who has not readied, or who aids', () => {
		const spent = [asset(1, OTTO, { is_leveraged: true })];
		expect(aidCommitWouldUnready(room(part(OTTO, true, 'interfere')), ACTOR, spent)).toBe(false);
		expect(aidCommitWouldUnready(room(part(OTTO, false, 'interfere')), ACTOR, [asset(1, OTTO)])).toBe(false);
		expect(aidCommitWouldUnready(room(part(OTTO, true, 'aid')), ACTOR, [asset(1, OTTO)])).toBe(false);
		expect(aidCommitWouldUnready(room(part(OTTO, true)), ACTOR, [asset(1, OTTO)])).toBe(false);
	});
});
