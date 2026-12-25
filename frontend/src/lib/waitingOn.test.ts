import { describe, it, expect } from 'vitest';
import type { DiceRoll, Plan, RowState, RowStateKind } from '#lib/api/index.js';
import {
	mainEventWaitingOn,
	type MainEventWaitingOnInput,
	type Waitee,
	shakeUpWaitingOn,
	type ShakeUpWaitingOnInput,
} from './waitingOn';

// ── Fixtures ───────────────────────────────────────────────────────────────
// The derivation reads only a handful of fields off each input; minimal casts
// keep the fixtures focused on what actually drives the logic.

const roll = (over: Partial<DiceRoll>) => ({ stage: 'voting', outcome: null, ...over }) as DiceRoll;

function rowState(kind: RowStateKind, over: Partial<RowState> = {}): RowState {
	return { kind, ...over };
}

/** Build a full input with empty/neutral defaults; override per test. */
function input(over: Partial<MainEventWaitingOnInput> = {}): MainEventWaitingOnInput {
	return {
		rowState: null,
		activeRoll: null,
		maxRefresh: 0,
		...over,
	};
}

/** IDs of the player-kind waitees, in order. */
const playerIDs = (waitees: Waitee[]): number[] =>
	waitees.filter((w): w is { kind: 'player'; playerID: number } => w.kind === 'player').map((w) => w.playerID);

// ── The founding regression ──────────────────────────────────────────────────
// The June 2026 bug: while a plan resolved, the bar named the focus player (a
// bystander) instead of the actor. The fix made the backend name the preparer
// in acting_player_ids; this layer must read it verbatim and NEVER fall back to
// the focus player.

describe('plan_resolving — the founding regression', () => {
	it('names the preparer from acting_player_ids, not the focus player', () => {
		// The resolving plan belongs to preparer 3; nothing here names 7.
		const got = mainEventWaitingOn(
			input({
				rowState: rowState('plan_resolving', { plan_id: 99, acting_player_ids: [3] }),
			}),
		);
		expect(playerIDs(got.waitees)).toEqual([3]);
		expect(playerIDs(got.waitees)).not.toContain(7); // never a focus bystander
		expect(got.stepLabel).toBe('the next step');
	});

	it('does NOT fall back to a focus player when the acting set is empty', () => {
		// The old client-side proxy used focus as a fallback — that was the bug.
		// With no acting set, the honest answer is "no one named", not "focus".
		const got = mainEventWaitingOn(input({ rowState: rowState('plan_resolving', { acting_player_ids: [] }) }));
		expect(got.waitees).toEqual([]);
	});

	it('plan_pending names the preparer the same way', () => {
		const got = mainEventWaitingOn(input({ rowState: rowState('plan_pending', { acting_player_ids: [3] }) }));
		expect(playerIDs(got.waitees)).toEqual([3]);
		expect(got.stepLabel).toBe('the next step');
	});
});

// ── Make Demands' narration, before its roll ──────────────────────────────────
// The demander alone owes it (the server names them: handler.mdNarrationOpen). The step reads
// "state the demand", and the leverage/keep-or-change windows on the TARGET plan keep their own
// row kinds: nothing here is "pre-roll".
describe("plan_resolving — the demand's narration", () => {
	const DEMANDER = 3;
	const demand = (resolution: Record<string, unknown> = {}) =>
		({
			id: 21,
			plan_type: 'make_demands',
			status: 'resolving',
			preparer_id: DEMANDER,
			targeted_plan_id: 20,
			resolution_data: JSON.stringify(resolution),
		}) as unknown as Plan;
	const waiting = (plan: Plan, activeRoll: DiceRoll | null = null) =>
		mainEventWaitingOn(
			input({
				rowState: rowState('plan_resolving', { plan_id: 21, acting_player_ids: [DEMANDER] }),
				plans: [plan],
				activeRoll,
			}),
		);

	it('names the demander alone and the step by what they owe', () => {
		const got = waiting(demand());
		expect(playerIDs(got.waitees)).toEqual([DEMANDER]);
		expect(got.stepLabel).toBe('state the demand');
	});

	it('is not the step once the roll is open or the narration is said', () => {
		expect(waiting(demand({ make_demands: { narration_done: true } })).stepLabel).toBe('the next step');
		expect(waiting(demand(), roll({ plan_id: 21, stage: 'leverage' })).stepLabel).toBe('the next step');
	});
});

// ── Sub-phase gates read acting_player_ids verbatim ──────────────────────────

describe('actor-naming sub-phase kinds', () => {
	const cases: Array<{ kind: RowStateKind; label: string }> = [
		{ kind: 'await_demand_counter', label: 'the counter-demand' },
		{ kind: 'await_demand_draft_pick', label: 'draft pick' },
		{ kind: 'await_demand_leverage', label: 'leverage on the roll' },
		{ kind: 'await_demand_retarget', label: 'keep or change the target' },
		{ kind: 'await_festivity_guest_turn', label: 'the festivity' },
		{ kind: 'await_festivity_challenge_response', label: 'answer the challenge' },
		{ kind: 'await_duel_bout', label: 'the bout' },
		{ kind: 'await_take_consent', label: 'consent to the take' },
		{ kind: 'await_question_answer', label: 'answer the question' },
		{ kind: 'await_courtier_response', label: 'respond to the exchange' },
		{ kind: 'await_plan_reaim', label: 'choose a new target' },
		{ kind: 'await_main_character_choice', label: 'choose a new main character' },
		{ kind: 'await_endgame_vote', label: 'how will the game end?' },
	];
	it.each(cases)('$kind → names acting_player_ids with label "$label"', ({ kind, label }) => {
		const got = mainEventWaitingOn(input({ rowState: rowState(kind, { acting_player_ids: [5] }) }));
		expect(playerIDs(got.waitees)).toEqual([5]);
		expect(got.stepLabel).toBe(label);
	});

	it('await_endgame_vote names every player who still owes a vote', () => {
		// Everyone votes, so the bar routinely names the whole table — and there
		// is nothing that shortens the wait, which is why naming them matters.
		const got = mainEventWaitingOn(
			input({ rowState: rowState('await_endgame_vote', { acting_player_ids: [1, 2, 3] }) }),
		);
		expect(playerIDs(got.waitees)).toEqual([1, 2, 3]);
		expect(got.stepLabel).toBe('how will the game end?');
	});

	it('multi-actor kinds list every named player (duel staking)', () => {
		const got = mainEventWaitingOn(input({ rowState: rowState('await_duel_staking', { acting_player_ids: [3, 4] }) }));
		expect(playerIDs(got.waitees)).toEqual([3, 4]);
		expect(got.stepLabel).toBe('stake for the duel');
	});

	it('liaise_resolving and await_chronicle_choices list every named player', () => {
		expect(
			playerIDs(
				mainEventWaitingOn(input({ rowState: rowState('liaise_resolving', { acting_player_ids: [1, 2] }) })).waitees,
			),
		).toEqual([1, 2]);
		expect(
			playerIDs(
				mainEventWaitingOn(input({ rowState: rowState('await_chronicle_choices', { acting_player_ids: [2, 9] }) }))
					.waitees,
			),
		).toEqual([2, 9]);
	});

	it('await_counter_propaganda names whoever the server lists', () => {
		const got = mainEventWaitingOn(
			input({ rowState: rowState('await_counter_propaganda', { acting_player_ids: [5, 9] }) }),
		);
		expect(playerIDs(got.waitees)).toEqual([5, 9]);
		expect(got.stepLabel).toBe('counter-propaganda');
	});

	it('await_introductions_marginalia names whoever owes a newcomer’s marginalia', () => {
		const got = mainEventWaitingOn(
			input({
				rowState: rowState('await_introductions_marginalia', { acting_player_ids: [4, 5] }),
			}),
		);
		expect(playerIDs(got.waitees)).toEqual([4, 5]);
		expect(got.stepLabel).toBe('describe a newcomer');
	});
});

// ── Dice roll ────────────────────────────────────────────────────────────────
// Session 1 (adr/NOTIFICATIONS_PLAN.md) moved the roll override server-side:
// await_dice_roll is just another rowState.kind, reading acting_player_ids
// like every other kind. activeRoll now survives only for its `stage`, to
// pick the step label.

describe('await_dice_roll', () => {
	it('decide_vote label, actor named via acting_player_ids', () => {
		const got = mainEventWaitingOn(
			input({
				rowState: rowState('await_dice_roll', { roll_id: 1, acting_player_ids: [8] }),
				activeRoll: roll({ stage: 'decide_vote', actor_id: 8 }),
			}),
		);
		expect(playerIDs(got.waitees)).toEqual([8]);
		expect(got.stepLabel).toBe('call a difficulty vote?');
	});

	it('voting label', () => {
		const got = mainEventWaitingOn(
			input({
				rowState: rowState('await_dice_roll', { acting_player_ids: [1, 3] }),
				activeRoll: roll({ stage: 'voting' }),
			}),
		);
		expect(playerIDs(got.waitees)).toEqual([1, 3]);
		expect(got.stepLabel).toBe('difficulty vote');
	});

	// The leverage step's ask depends on who is being asked: everyone but the
	// actor aids or interferes, and the actor's move is the roll itself.
	it('leverage: a non-actor is asked to aid or interfere', () => {
		const got = mainEventWaitingOn(
			input({
				rowState: rowState('await_dice_roll', { acting_player_ids: [2, 8] }),
				activeRoll: roll({ stage: 'leverage', actor_id: 8 }),
				currentPlayerID: 2,
			}),
		);
		expect(playerIDs(got.waitees)).toEqual([2, 8]);
		expect(got.stepLabel).toBe('aid or interfere');
	});

	it('leverage: the actor, looking, is asked for the roll even while others are unready', () => {
		const got = mainEventWaitingOn(
			input({
				rowState: rowState('await_dice_roll', { acting_player_ids: [2, 8] }),
				activeRoll: roll({ stage: 'leverage', actor_id: 8 }),
				currentPlayerID: 8,
			}),
		);
		expect(got.stepLabel).toBe('the roll');
	});

	// The actor's shortcut to "the roll" holds only while the ACTOR still owes something.
	// A ready actor, looking, is not asked for the roll: what the table waits on is what
	// bob still has to aid or interfere with.
	it('leverage: an actor who has readied, looking, still sees what the others owe', () => {
		const got = mainEventWaitingOn(
			input({
				rowState: rowState('await_dice_roll', { acting_player_ids: [2] }),
				activeRoll: roll({ stage: 'leverage', actor_id: 8 }),
				currentPlayerID: 8,
			}),
		);
		expect(playerIDs(got.waitees)).toEqual([2]);
		expect(got.stepLabel).toBe('aid or interfere');
	});

	it('leverage: once only the actor is left, it is the roll whoever is looking', () => {
		const got = mainEventWaitingOn(
			input({
				rowState: rowState('await_dice_roll', { acting_player_ids: [8] }),
				activeRoll: roll({ stage: 'leverage', actor_id: 8 }),
				currentPlayerID: 2,
			}),
		);
		expect(got.stepLabel).toBe('the roll');
	});

	it('falls back to "the roll" when activeRoll has not loaded yet', () => {
		const got = mainEventWaitingOn(
			input({ rowState: rowState('await_dice_roll', { acting_player_ids: [2] }), activeRoll: null }),
		);
		expect(got.stepLabel).toBe('the roll');
	});
});

// ── Delay reveal ─────────────────────────────────────────────────────────────

describe('await_delay_reveal', () => {
	it('names acting_player_ids and labels the reveal (make_war)', () => {
		const got = mainEventWaitingOn(
			input({
				rowState: rowState('await_delay_reveal', { acting_player_ids: [1, 2] }),
			}),
		);
		expect(playerIDs(got.waitees)).toEqual([1, 2]);
		expect(got.stepLabel).toBe('the delay reveal');
	});

	it('labels clandestinely_liaise the same way', () => {
		const got = mainEventWaitingOn(input({ rowState: rowState('await_delay_reveal') }));
		expect(got.stepLabel).toBe('the delay reveal');
	});

	it('needs no plan type to label the reveal', () => {
		const got = mainEventWaitingOn(input({ rowState: rowState('await_delay_reveal') }));
		expect(got.stepLabel).toBe('the delay reveal');
	});
});

describe('await_late_arrival', () => {
	it('waits on their player to describe the newcomer, by name', () => {
		const late_arrival = { id: 3, name: 'Sir Oswin', player_id: 2, origin_plan_id: 4 };
		const got = mainEventWaitingOn(
			input({ rowState: rowState('await_late_arrival', { acting_player_ids: [2], late_arrival }) }),
		);
		expect(playerIDs(got.waitees)).toEqual([2]);
		expect(got.stepLabel).toBe('describe Sir Oswin');
	});
});

// ── Row-advance gates ────────────────────────────────────────────────────────

describe('await_battle_cost / await_surrender_claim', () => {
	it('await_battle_cost names acting_player_ids and the cost of battle', () => {
		const got = mainEventWaitingOn(input({ rowState: rowState('await_battle_cost', { acting_player_ids: [1, 2] }) }));
		expect(playerIDs(got.waitees).sort()).toEqual([1, 2]);
		expect(got.stepLabel).toBe('pay the cost of battle');
	});

	it('await_surrender_claim names acting_player_ids and the surrender claims', () => {
		const got = mainEventWaitingOn(input({ rowState: rowState('await_surrender_claim', { acting_player_ids: [3] }) }));
		expect(playerIDs(got.waitees)).toEqual([3]);
		expect(got.stepLabel).toBe('take the spoils of war');
	});
});

// ── Focus-player kinds ───────────────────────────────────────────────────────
// These now read acting_player_ids like every other kind — the backend fills
// it with the focus player (or nothing, if none is set yet). There is no
// client-side focus fallback left.

describe('focus-player kinds', () => {
	it('scene_active / scene_setting name acting_player_ids', () => {
		expect(
			playerIDs(mainEventWaitingOn(input({ rowState: rowState('scene_active', { acting_player_ids: [4] }) })).waitees),
		).toEqual([4]);
		expect(
			playerIDs(mainEventWaitingOn(input({ rowState: rowState('scene_setting', { acting_player_ids: [4] }) })).waitees),
		).toEqual([4]);
	});

	it('post_scene_action names acting_player_ids and pluralizes the refresh offer', () => {
		const one = mainEventWaitingOn(
			input({ rowState: rowState('post_scene_action', { acting_player_ids: [4] }), maxRefresh: 1 }),
		);
		expect(playerIDs(one.waitees)).toEqual([4]);
		expect(one.stepLabel).toBe('prepare a plan, or refresh 1 asset');
		const many = mainEventWaitingOn(
			input({ rowState: rowState('post_scene_action', { acting_player_ids: [4] }), maxRefresh: 3 }),
		);
		expect(many.stepLabel).toBe('prepare a plan, or refresh 3 assets');
	});

	it('names no one when the backend sends an empty acting set (no focus player yet)', () => {
		expect(
			mainEventWaitingOn(input({ rowState: rowState('scene_setting', { acting_player_ids: [] }) })).waitees,
		).toEqual([]);
	});
});

// ── Loading / unknown states ──────────────────────────────────────────────────

describe('empty states', () => {
	it('null rowState (still loading) → no waitees', () => {
		expect(mainEventWaitingOn(input({ rowState: null })).waitees).toEqual([]);
	});
});

// ── Shake-Up ─────────────────────────────────────────────────────────────────
// Both steps are strictly sequential (reverse rank order), so the derivation
// should never fall back to naming "everyone" the way the old self-reported
// rolling skeleton did.

function shakeUpInput(over: Partial<ShakeUpWaitingOnInput> = {}): ShakeUpWaitingOnInput {
	return {
		step: null,
		currentRollerID: null,
		openSpend: null,
		currentActor: null,
		...over,
	};
}

describe('shakeUpWaitingOn', () => {
	it('step 1 names the current roller', () => {
		const got = shakeUpWaitingOn(shakeUpInput({ step: 1, currentRollerID: 5 }));
		expect(playerIDs(got.waitees)).toEqual([5]);
		expect(got.stepLabel).toBe('roll for tokens');
	});

	it('step 1 with no current roller (everyone has rolled) → no waitees', () => {
		const got = shakeUpWaitingOn(shakeUpInput({ step: 1, currentRollerID: null }));
		expect(got.waitees).toEqual([]);
	});

	// `player` takes a second argument, whom a demand is from: passed to `map` bare, it got the index.
	it('a reaction window names its reactors, with no demand on any of them', () => {
		const got = shakeUpWaitingOn(
			shakeUpInput({ step: 2, openSpend: { spend: { player_id: 3 }, pendingReactorIDs: [7, 1], commitReady: false } }),
		);
		expect(got.waitees).toStrictEqual([
			{ kind: 'player', playerID: 7 },
			{ kind: 'player', playerID: 1 },
		]);
	});

	it('step 2 with an open spend, all reactors clear, names the spender (not the next actor)', () => {
		const got = shakeUpWaitingOn(
			shakeUpInput({
				step: 2,
				openSpend: { spend: { player_id: 3 }, pendingReactorIDs: [], commitReady: true },
				currentActor: 9,
			}),
		);
		expect(playerIDs(got.waitees)).toEqual([3]);
		expect(got.stepLabel).toBe('pay or abandon the choice');
	});

	it('step 2 with an open spend and pending reactors names them, not the spender', () => {
		const got = shakeUpWaitingOn(
			shakeUpInput({
				step: 2,
				openSpend: { spend: { player_id: 3 }, pendingReactorIDs: [1, 2], commitReady: false },
				currentActor: 9,
			}),
		);
		expect(playerIDs(got.waitees)).toEqual([1, 2]);
		expect(got.stepLabel).toBe('react to the choice');
	});

	it('step 2 with no open spend names the current actor', () => {
		const got = shakeUpWaitingOn(shakeUpInput({ step: 2, currentActor: 4 }));
		expect(playerIDs(got.waitees)).toEqual([4]);
		expect(got.stepLabel).toBe('spend a token');
	});

	it('step 2 with no open spend and no current actor (no one holds tokens) → no waitees', () => {
		const got = shakeUpWaitingOn(shakeUpInput({ step: 2 }));
		expect(got.waitees).toEqual([]);
	});

	it('unknown/null step → no waitees', () => {
		expect(shakeUpWaitingOn(shakeUpInput({ step: null })).waitees).toEqual([]);
	});
});

// ── The Explosive Finale's row 13 ────────────────────────────────────────────
// Row 13's plans are all resolved and the mode gives that row no turns, so
// nobody is being waited on. The server ends the row itself off this kind, which
// makes it the one main-event kind the bar stays silent through.
describe('finale_row_complete', () => {
	it('names nobody — the row is over, not waiting on anyone', () => {
		const got = mainEventWaitingOn(input({ rowState: rowState('finale_row_complete', { acting_player_ids: [] }) }));
		expect(got.waitees).toEqual([]);
		expect(got.stepLabel).toBeUndefined();
	});
});

// ── A resolving plan names its own open step ─────────────────────────────────
// The server only knows a plan is resolving. The row state names the plan
// (plan_id), and the plan says which of its steps is open (plans/stepLabels), so
// the heading reads "Your move", "Place the addendum", not "the next step".

describe("a plan's own step", () => {
	const decree = (data: Record<string, unknown>): Plan =>
		({
			id: 9,
			plan_type: 'propose_decree',
			status: 'resolving',
			preparer_id: 3,
			resolution_data: JSON.stringify({ propose_decree: data }),
		}) as Plan;

	it('plan_resolving takes its label from the plan the row names', () => {
		const got = mainEventWaitingOn(
			input({
				rowState: rowState('plan_resolving', { plan_id: 9, acting_player_ids: [3] }),
				plans: [decree({ outcome: 'make', debate_started: true })],
			}),
		);
		expect(playerIDs(got.waitees)).toEqual([3]);
		expect(got.stepLabel).toBe('place the addendum');
	});

	it('reads the acting set where one phase has two asks', () => {
		const plans = [decree({ signatory_id: 4, debate_started: true })];
		const open = (acting: number[]) =>
			mainEventWaitingOn(
				input({ rowState: rowState('plan_resolving', { plan_id: 9, acting_player_ids: acting }), plans }),
			).stepLabel;
		expect(open([5])).toBe('join or decline the council');
		expect(open([4])).toBe('end the debate');
	});

	it("reads only the plan's own roll, not another plan's", () => {
		const duel = {
			id: 9,
			plan_type: 'propose_duel',
			status: 'resolving',
			preparer_id: 3,
			target_player_id: 4,
			resolution_data: JSON.stringify({ duel: { phase: 'roll' } }),
		} as Plan;
		const rowStateFor = rowState('plan_resolving', { plan_id: 9, acting_player_ids: [3] });
		const own = roll({ plan_id: 9, outcome: 'mar', stage: 'resolved' });
		const other = roll({ plan_id: 12, outcome: 'mar', stage: 'resolved' });
		expect(mainEventWaitingOn(input({ rowState: rowStateFor, plans: [duel], activeRoll: own })).stepLabel).toBe(
			'take staked assets or spare them',
		);
		expect(mainEventWaitingOn(input({ rowState: rowStateFor, plans: [duel], activeRoll: other })).stepLabel).toBe(
			'the next step',
		);
	});

	it('a plan still pending has no step yet, whatever its data says', () => {
		const rs = rowState('plan_pending', { plan_id: 9, acting_player_ids: [3] });
		expect(
			mainEventWaitingOn(input({ rowState: rs, plans: [{ ...decree({}), status: 'pending' } as Plan] })).stepLabel,
		).toBe('the next step');
	});

	it('falls back to "the next step" when the plan cannot say', () => {
		const rs = rowState('plan_resolving', { plan_id: 9, acting_player_ids: [3] });
		// Not loaded yet, or not the one the row names.
		expect(mainEventWaitingOn(input({ rowState: rs })).stepLabel).toBe('the next step');
		expect(mainEventWaitingOn(input({ rowState: rs, plans: [{ ...decree({}), id: 10 }] })).stepLabel).toBe(
			'the next step',
		);
		// A moment with no step for a player (the dice landed, the result is not recorded yet).
		expect(
			mainEventWaitingOn(
				input({
					rowState: rs,
					plans: [decree({ debate_started: true })],
					activeRoll: roll({ plan_id: 9, outcome: 'make', stage: 'resolved' }),
				}),
			).stepLabel,
		).toBe('the next step');
	});

	it('a Liaise phase kind names the phase, and keeps "the liaison" without the plan', () => {
		const liaise = {
			id: 9,
			plan_type: 'clandestinely_liaise',
			status: 'resolving',
			preparer_id: 3,
			resolution_data: JSON.stringify({ liaise: { phase: 'things_we_share' } }),
		} as Plan;
		const rs = rowState('liaise_resolving', { plan_id: 9, acting_player_ids: [3, 4] });
		expect(mainEventWaitingOn(input({ rowState: rs, plans: [liaise] })).stepLabel).toBe('things we share');
		expect(mainEventWaitingOn(input({ rowState: rs })).stepLabel).toBe('the liaison');
	});

	it("an Exchange Courtiers target's kind names the ask, and keeps its own label without the plan", () => {
		const courtiers = {
			id: 9,
			plan_type: 'exchange_courtiers',
			status: 'resolving',
			preparer_id: 3,
			target_player_id: 4,
			resolution_data: JSON.stringify({ exchange_courtiers: { phase: 'messy_break' } }),
		} as Plan;
		const rs = rowState('await_courtier_response', { plan_id: 9, acting_player_ids: [4] });
		expect(mainEventWaitingOn(input({ rowState: rs, plans: [courtiers] })).stepLabel).toBe('break a marginalia');
		expect(mainEventWaitingOn(input({ rowState: rs })).stepLabel).toBe('respond to the exchange');
	});

	it("a Seek Answers question is the target's alone to answer: the actor's picks wait behind it", () => {
		const seek = {
			id: 9,
			plan_type: 'seek_answers',
			status: 'resolving',
			preparer_id: 3,
			resolution_data: JSON.stringify({
				make_mar_choices: [{ option: 'ask_question' }, { option: 'declare_truth' }],
				seek_answers: { pre_roll_done: true, pending_question: { target_id: 4, question: 'Why?', vetoable: false } },
			}),
		} as Plan;
		const at = (acting: number[]) =>
			mainEventWaitingOn(
				input({
					rowState: rowState('await_question_answer', { plan_id: 9, acting_player_ids: acting }),
					plans: [seek],
				}),
			).stepLabel;
		expect(at([4])).toBe('answer the question');
		// The server names the target alone while a question is out, so there is one ask.
		// Not loaded yet: the kind's own label.
		expect(
			mainEventWaitingOn(input({ rowState: rowState('await_question_answer', { acting_player_ids: [4, 3] }) }))
				.stepLabel,
		).toBe('answer the question');
	});

	it('a Make Introductions mar asks one thing at a time: the fates, then the writing', () => {
		const mi = (outcomes: unknown[]) =>
			({
				id: 9,
				plan_type: 'make_introductions',
				status: 'resolving',
				preparer_id: 3,
				resolution_data: JSON.stringify({
					choice_auto_applied: true,
					make_introductions: { peer_count: 2, mar_pending: true, mar_outcomes: outcomes },
				}),
			}) as Plan;
		const author = { draft_id: 'a', outcome: 'other_retinue', author_player_id: 4, done: false };
		// A fate still to settle: the server names the actor alone (plan_resolving), even
		// with a recipient already assigned.
		const fates = rowState('plan_resolving', { plan_id: 9, acting_player_ids: [3] });
		expect(mainEventWaitingOn(input({ rowState: fates, plans: [mi([author])] })).stepLabel).toBe(
			'settle each newcomer',
		);
		// Every fate settled: the writers alone.
		const writing = rowState('await_introductions_marginalia', { plan_id: 9, acting_player_ids: [4, 5] });
		expect(
			mainEventWaitingOn(
				input({ rowState: writing, plans: [mi([author, { ...author, draft_id: 'b', author_player_id: 5 }])] }),
			).stepLabel,
		).toBe('describe a newcomer');
		expect(mainEventWaitingOn(input({ rowState: writing })).stepLabel).toBe('describe a newcomer');
	});

	it("leaves every kind that is not a plan's own umbrella to its own label", () => {
		// The plan is named but is not asked: these kinds already say one thing each.
		const got = mainEventWaitingOn(
			input({
				rowState: rowState('await_duel_bout', { plan_id: 9, acting_player_ids: [4] }),
				plans: [decree({ outcome: 'make', debate_started: true })],
			}),
		);
		expect(got.stepLabel).toBe('the bout');
	});
});

// The server says who acts under a Make Demands draw (RowState.demanded_player_ids, from the
// seat where the substitution is made) and in what order; this layer draws it and decides nothing.
describe('a player acting under a demand', () => {
	it("carries the demand onto the name it belongs to, in the server's order", () => {
		const out = mainEventWaitingOn(
			input({
				rowState: rowState('await_dice_roll', {
					roll_id: 1,
					acting_player_ids: [8, 5, 9],
					demanded_player_ids: [8],
					demanded_from_id: 5,
				}),
				activeRoll: roll({ stage: 'leverage' }),
			}),
		);
		expect(out.waitees).toEqual([
			{ kind: 'player', playerID: 8, demandedFrom: 5 },
			{ kind: 'player', playerID: 5 },
			{ kind: 'player', playerID: 9 },
		]);
	});

	it('names the demand it is under, from the row state and the plans, for the who-line hand', () => {
		const target = { id: 9, plan_type: 'spread_rumors', preparer_id: 5 };
		const demand = {
			id: 20,
			plan_type: 'make_demands',
			status: 'resolved',
			result: 'make',
			preparer_id: 8,
			targeted_plan_id: 9,
		};
		const out = mainEventWaitingOn(
			input({
				rowState: rowState('plan_resolving', {
					plan_id: 9,
					acting_player_ids: [8],
					demanded_player_ids: [8],
					demanded_from_id: 5,
				}),
				plans: [target, demand] as never,
			}),
		);
		expect(out.demand).toEqual({ planID: 9, demanderID: 8 });
	});

	it('names none when nobody acts under a demand, or the plan is not loaded', () => {
		const out = mainEventWaitingOn(
			input({ rowState: rowState('plan_resolving', { plan_id: 9, acting_player_ids: [8] }) }),
		);
		expect(out.demand).toBeUndefined();
		const unloaded = mainEventWaitingOn(
			input({
				rowState: rowState('plan_resolving', {
					plan_id: 9,
					acting_player_ids: [8],
					demanded_player_ids: [8],
					demanded_from_id: 5,
				}),
			}),
		);
		expect(unloaded.demand).toBeUndefined();
	});

	it('leaves a row with no demanded players exactly as it was', () => {
		const out = mainEventWaitingOn(
			input({ rowState: rowState('plan_resolving', { plan_id: 1, acting_player_ids: [8] }) }),
		);
		expect(out.waitees).toEqual([{ kind: 'player', playerID: 8 }]);
	});
});
