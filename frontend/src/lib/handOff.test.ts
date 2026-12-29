import { describe, expect, it } from 'vitest';
import {
	createHandOff,
	HAND_OFF_MAX_MS,
	inSendOrder,
	stepHasGone,
	within,
	type HandOffView,
	type StepRead,
	type AheadWrite,
} from './handOff.js';
import type { Plan, RowState } from '#lib/api/index.js';
import { EventTypes, type WSMessage } from './ws.js';

const msg = (type: string, payload: Record<string, unknown> = {}): WSMessage => ({ type, payload });
const rowState = msg(EventTypes.RowStateChanged);
const resolved = msg(EventTypes.PlanResolved, { plan_id: 4 });
const post = msg(EventTypes.ScenePostCreated);

const row = (kind: string, over: Partial<RowState> = {}) => ({ kind, ...over }) as RowState;
const plan = (id: number, status: Plan['status'] = 'resolving') =>
	({ id, status, plan_type: 'seek_answers', preparer_id: 1 }) as Plan;

const view = (over: Partial<HandOffView> = {}): HandOffView => ({
	phase: 'main_event',
	rowState: row('plan_resolving', { plan_id: 4 }),
	turnSceneID: null,
	plans: [plan(4)],
	viewerID: 1,
	...over,
});

/** A hand-off with a hand-cranked timer. `applied` is the order the page heard things in. */
function harness(v: HandOffView = view()) {
	const applied: string[] = [];
	/** How much had been applied each time the page was told of a new step. */
	const newSteps: number[] = [];
	const timers: Array<{ ms: number; fn: () => void; cancelled: boolean }> = [];
	const handOff = createHandOff({
		view: () => v,
		apply: (m) => applied.push(m.type),
		newStep: () => newSteps.push(applied.length),
		after: (ms, fn) => {
			const timer = { ms, fn, cancelled: false };
			timers.push(timer);
			return () => (timer.cancelled = true);
		},
	});
	const live = () => timers.filter((t) => !t.cancelled);
	return { handOff, applied, newSteps, timers, live };
}

/** A page whose state the messages really change, with a hand-cranked cap. `newSteps` is how much had been
 *  applied each time the page was told its step had gone. */
function moving(over: Partial<HandOffView> = {}) {
	const state = view(over);
	const applied: string[] = [];
	const newSteps: number[] = [];
	const timers: Array<{ ms: number; fn: () => void; cancelled: boolean }> = [];
	const handOff = createHandOff({
		// A snapshot, as the page's is: one taken before a run must not change with it.
		view: () => ({ ...state }),
		apply: (m) => {
			applied.push(m.type);
			if (m.type === EventTypes.PlanResolved) state.plans = [plan(4, 'resolved')];
			if (m.type === EventTypes.SceneEnded) state.turnSceneID = null;
			if (m.type === EventTypes.RowStateChanged) state.rowState = m.payload.row_state as RowState;
		},
		newStep: () => newSteps.push(applied.length),
		after: (ms, fn) => {
			const timer = { ms, fn, cancelled: false };
			timers.push(timer);
			return () => (timer.cancelled = true);
		},
	});
	const live = () => timers.filter((t) => !t.cancelled);
	return { handOff, applied, newSteps, state, timers, live };
}

const moveOn = msg(EventTypes.RowStateChanged, { row_state: row('scene_setting') });

describe('stepHasGone', () => {
	const gone = (before: Partial<HandOffView>, after: Partial<HandOffView>) => stepHasGone(view(before), view(after));

	it('a plan’s card gone or replaced, a turn scene ended, the preparation step left', () => {
		expect(gone({}, { plans: [plan(4, 'resolved')] })).toBe(true);
		expect(gone({}, { plans: [plan(5)] })).toBe(true);
		expect(gone({ turnSceneID: 9, plans: [] }, { turnSceneID: null, plans: [] })).toBe(true);
		const preparing = { rowState: row('post_scene_action'), plans: [] };
		expect(gone(preparing, { rowState: row('scene_setting'), plans: [] })).toBe(true);
	});

	it('scene setup left for the scene it opens, and not by a second read of the same setup', () => {
		const setting = { rowState: row('scene_setting'), plans: [] };
		const playing = { rowState: row('scene_active', { scene_id: 9 }), turnSceneID: 9, plans: [] };
		expect(gone(setting, playing)).toBe(true);
		expect(gone(setting, setting)).toBe(false);
	});

	it('a war holding the row, a claim of it, a delay vote', () => {
		const war = { plans: [], rowState: row('await_battle_cost', { war_id: 2 }) };
		expect(gone(war, { plans: [], rowState: row('scene_setting') })).toBe(true);
		expect(gone(war, { plans: [], rowState: row('await_battle_cost', { war_id: 2 }) })).toBe(false);
		const claim = { plans: [], rowState: row('await_surrender_claim', { claim_id: 8 }) };
		expect(gone(claim, { plans: [], rowState: row('scene_setting') })).toBe(true);
		// Every claimant's picker stays while another takes theirs: the row state then names the next claim.
		expect(gone(claim, { plans: [], rowState: row('await_surrender_claim', { claim_id: 9 }) })).toBe(false);
		// A claim followed by the war's cost keeps the panel; a cost followed by a claim opens the spoils at
		// their top, since the payer's form is spent and no picker was open.
		expect(gone(claim, { plans: [], rowState: row('await_battle_cost', { war_id: 2 }) })).toBe(false);
		expect(gone(war, { plans: [], rowState: row('await_surrender_claim', { claim_id: 8 }) })).toBe(true);
		expect(gone(war, { plans: [], rowState: row('await_battle_cost', { war_id: 3 }) }), 'another war').toBe(true);
		const vote = { plans: [plan(4, 'pending')], rowState: row('await_delay_reveal', { plan_id: 4 }) };
		expect(gone(vote, { ...vote, rowState: row('scene_setting') })).toBe(true);
		expect(gone(vote, vote)).toBe(false);
		// Two newcomers due on one row: the second is a new step though the kind is the same.
		const arriving = (id: number) => ({
			plans: [],
			rowState: row('await_late_arrival', { late_arrival: { id, name: 'A', player_id: 1, origin_plan_id: 4 } }),
		});
		expect(gone(arriving(1), arriving(2))).toBe(true);
		expect(gone(arriving(1), arriving(1))).toBe(false);
		expect(gone(arriving(1), { plans: [], rowState: row('scene_setting') })).toBe(true);
	});

	it('a step appearing where there was none, or an unchanged one, is no step gone', () => {
		expect(gone({ plans: [], rowState: null }, { plans: [plan(4)] })).toBe(false);
		expect(gone({}, {})).toBe(false);
		expect(gone({ turnSceneID: 9, plans: [] }, { turnSceneID: 9, plans: [] })).toBe(false);
	});

	it('nothing is gone outside the Main Event, which alone hands over by row state', () => {
		for (const phase of ['lobby', 'prologue', 'shake_up', 'ended', null]) {
			expect(gone({ phase }, { phase, plans: [] }), String(phase)).toBe(false);
		}
	});
});

// A frame is everything one move says, in the order the server made it.
describe('createHandOff: a frame from the socket', () => {
	it('is applied in one run, in order, with nothing held and no cap set', () => {
		const h = harness();
		h.handOff.receive([resolved, msg(EventTypes.PlanResolving), rowState]);
		expect(h.applied).toEqual([EventTypes.PlanResolved, EventTypes.PlanResolving, EventTypes.RowStateChanged]);
		expect(h.timers).toEqual([]);
	});

	it('a lone message, a row state with nothing held, goes straight through', () => {
		const h = harness();
		h.handOff.receive([rowState]);
		h.handOff.receive([msg(EventTypes.PlanUpdated)]);
		expect(h.applied).toEqual([EventTypes.RowStateChanged, EventTypes.PlanUpdated]);
		expect(h.timers).toEqual([]);
	});

	it('chat lines in it are added first, ahead of the rest', () => {
		const h = harness();
		h.handOff.receive([resolved, post, rowState, msg(EventTypes.TypingUpdate)]);
		expect(h.applied).toEqual([
			EventTypes.ScenePostCreated,
			EventTypes.TypingUpdate,
			EventTypes.PlanResolved,
			EventTypes.RowStateChanged,
		]);
	});

	it('a frame of chat alone applies the lines and nothing else', () => {
		const h = harness();
		h.handOff.receive([post, msg(EventTypes.ScenePostEdited)]);
		expect(h.applied).toEqual([EventTypes.ScenePostCreated, EventTypes.ScenePostEdited]);
		expect(h.timers).toEqual([]);
	});

	it('a frame that ends in a new phase is applied whole: the last turn of the last row sends no row state', () => {
		const h = harness(view({ rowState: row('post_scene_action') }));
		h.handOff.receive([msg(EventTypes.FocusChanged), msg(EventTypes.PhaseChanged)]);
		expect(h.applied).toEqual([EventTypes.FocusChanged, EventTypes.PhaseChanged]);
	});

	it('a message that cannot be applied does not take the rest of its frame down with it', () => {
		const applied: string[] = [];
		const handOff = createHandOff({
			view: () => view(),
			apply: (m) => {
				if (m.type === EventTypes.PlanResolved) throw new Error('bad payload');
				applied.push(m.type);
			},
			after: () => () => {},
		});
		const error = console.error;
		console.error = () => {};
		try {
			handOff.receive([resolved, rowState]);
		} finally {
			console.error = error;
		}
		expect(applied).toEqual([EventTypes.RowStateChanged]);
	});

	it('tells the page of a new step once, after the whole frame is applied', () => {
		const h = moving();
		h.handOff.receive([rowState]);
		expect(h.newSteps, 'the step did not go').toEqual([]);
		h.handOff.receive([resolved, moveOn]);
		expect(h.newSteps, 'told after both messages').toEqual([3]);
		h.handOff.flush();
		expect(h.newSteps, 'nothing left to apply').toEqual([3]);
	});

	it('a frame through two row states is drawn from the last: no step of the passage is left behind', () => {
		const h = moving({ rowState: row('post_scene_action'), plans: [] });
		const mid = msg(EventTypes.RowStateChanged, { row_state: row('plan_resolving', { plan_id: 4 }) });
		h.handOff.receive([mid, moveOn]);
		expect(h.state.rowState?.kind).toBe('scene_setting');
		expect(h.newSteps, 'one move, one new step').toHaveLength(1);
	});

	it('a conscripted main character is no new step: the others choosing keep their place', () => {
		const h = moving({ rowState: row('await_main_character_choice'), plans: [] });
		h.handOff.receive([msg(EventTypes.AssetCreated, { asset: { is_main_character: true } }), moveOn]);
		expect(h.applied).toEqual([EventTypes.AssetCreated, EventTypes.RowStateChanged]);
		expect(h.newSteps).toEqual([]);
	});

	it('a frame that opens with asset.created is a new step when the step on screen was another: a last arrival', () => {
		// Make Introductions' last arrival, Propose Decree and others open with asset.created too.
		const h = moving({ rowState: row('plan_resolving', { plan_id: 4 }) });
		h.handOff.receive([msg(EventTypes.AssetCreated, { asset: { is_main_character: false } }), resolved, moveOn]);
		expect(h.newSteps).toHaveLength(1);
		const prep = moving({ rowState: row('post_scene_action'), plans: [] });
		prep.handOff.receive([msg(EventTypes.AssetCreated, { asset: { is_main_character: true } }), moveOn]);
		expect(prep.newSteps, 'not choosing: the preparation step goes').toHaveLength(1);
	});

	it('destroy drops what is held and calls off the cap', () => {
		const h = moving();
		h.handOff.read({ plans: [plan(4, 'resolved')], apply: () => h.applied.push('read') });
		expect(h.live()).toHaveLength(1);
		h.handOff.destroy();
		expect(h.live()).toEqual([]);
		h.handOff.flush();
		expect(h.applied).toEqual([]);
	});
});

const war = (id: number, ...claims: number[]) =>
	({ war_id: id, open_claims: claims.map((c) => ({ id: c })) }) as StepRead['endsWar'];

// A read and a socket are separate connections, so a read can land at any point of a hand-off. It
// must never take the step away before the row state has said what replaces it.
describe('createHandOff: a read', () => {
	/** A page on a plan's card or a turn scene, whose state the messages and reads really change. */
	function page(over: Partial<HandOffView> = {}) {
		const state = view(over);
		const applied: string[] = [];
		let newSteps = 0;
		let cap: (() => void) | null = null;
		const handOff = createHandOff({
			view: () => ({ ...state }),
			apply: (m) => {
				applied.push(m.type);
				if (m.type === EventTypes.PlanResolved) state.plans = [plan(4, 'resolved')];
				if (m.type === EventTypes.SceneEnded) state.turnSceneID = null;
				if (m.type === EventTypes.RowStateChanged) state.rowState = m.payload.row_state as RowState;
			},
			newStep: () => newSteps++,
			after: (ms, fn) => {
				expect(ms).toBe(HAND_OFF_MAX_MS);
				cap = fn;
				return () => (cap = null);
			},
		});
		const read = (r: Omit<StepRead, 'apply'>, name = 'read') =>
			handOff.read({
				...r,
				apply: () => {
					applied.push(name);
					if (r.plans) state.plans = r.plans;
					if (r.turnSceneID !== undefined) state.turnSceneID = r.turnSceneID;
				},
			});
		return { handOff, read, applied, state, newSteps: () => newSteps, cap: () => cap };
	}

	const gone = { plans: [plan(4, 'resolved')] };
	const next = msg(EventTypes.RowStateChanged, { row_state: row('scene_setting') });

	it('before the message: waits for it and the row state, and goes first', () => {
		const p = page();
		p.read(gone);
		expect(p.applied).toEqual([]);
		p.handOff.receive([resolved]);
		expect(p.applied).toEqual([]);
		p.handOff.receive([next]);
		expect(p.applied).toEqual(['read', EventTypes.PlanResolved, EventTypes.RowStateChanged]);
		expect(p.cap(), 'the cap is called off').toBeNull();
		expect(p.newSteps()).toBe(1);
	});

	it('the whole frame at once: the read goes first, then the frame', () => {
		const p = page();
		p.read(gone);
		p.handOff.receive([resolved, next]);
		expect(p.applied).toEqual(['read', EventTypes.PlanResolved, EventTypes.RowStateChanged]);
		expect(p.newSteps()).toBe(1);
	});

	it('after the frame: applied at once, there being nothing left to take', () => {
		const p = page();
		p.handOff.receive([resolved, next]);
		p.read(gone);
		expect(p.applied).toEqual([EventTypes.PlanResolved, EventTypes.RowStateChanged, 'read']);
	});

	it('a frame that arrives while it waits goes in behind it, whole, and lets it go only with a row state', () => {
		const p = page();
		p.read(gone);
		p.handOff.receive([msg(EventTypes.PlanUpdated), msg(EventTypes.PlanPrepared)]);
		expect(p.applied).toEqual([]);
		p.handOff.receive([resolved]);
		expect(p.applied).toEqual([]);
		expect(p.cap(), 'timed from the read').not.toBeNull();
		p.cap()!();
		expect(p.applied).toEqual(['read', EventTypes.PlanUpdated, EventTypes.PlanPrepared, EventTypes.PlanResolved]);
	});

	it('no row state at all: applied after the cap', () => {
		const p = page();
		p.read(gone);
		expect(p.applied).toEqual([]);
		p.cap()!();
		expect(p.applied).toEqual(['read']);
	});

	it('a message that arrives while it waits is applied after it, so it is not undone', () => {
		const p = page();
		p.read(gone);
		p.handOff.receive([msg(EventTypes.PlanUpdated)]);
		p.handOff.receive([post]);
		expect(p.applied, 'chat passes').toEqual([EventTypes.ScenePostCreated]);
		p.handOff.receive([next]);
		expect(p.applied).toEqual([
			EventTypes.ScenePostCreated,
			'read',
			EventTypes.PlanUpdated,
			EventTypes.RowStateChanged,
		]);
	});

	it('one that keeps the card is applied at once, held hand-off or not', () => {
		const p = page();
		p.read({ plans: [plan(4), plan(5, 'pending')] });
		expect(p.applied).toEqual(['read']);
		p.read(gone, 'held');
		p.read({ plans: [plan(4)] }, 'second');
		expect(p.applied, 'the one keeping the card does not wait behind the one taking it').toEqual(['read', 'second']);
	});

	it('a scene read the same: the scene stays until the row state', () => {
		const p = page({ plans: [], turnSceneID: 9, rowState: row('scene_active', { scene_id: 9 }) });
		p.read({ turnSceneID: null });
		expect(p.applied).toEqual([]);
		p.handOff.receive([next]);
		expect(p.applied).toEqual(['read', EventTypes.RowStateChanged]);
	});

	it('a new card waits too, unless the row state on screen already names it', () => {
		const preparing = page({ plans: [plan(5, 'pending')], rowState: row('post_scene_action') });
		preparing.read({ plans: [plan(5)] });
		expect(preparing.applied, 'the preparation step would give way to it').toEqual([]);

		// A duel inside a festivity is read after its row state: nothing more is coming.
		const duel = page({ rowState: row('await_duel_staking', { plan_id: 5 }) });
		duel.read({ plans: [plan(5), plan(4, 'pending')] });
		expect(duel.applied).toEqual(['read']);
	});

	it('a row state sent before the change still names the card, and does not release the read', () => {
		const p = page();
		p.read(gone);
		p.handOff.receive([msg(EventTypes.RowStateChanged, { row_state: row('plan_resolving', { plan_id: 4 }) })]);
		expect(p.applied).toEqual([]);
		p.handOff.receive([resolved]);
		p.handOff.receive([next]);
		expect(p.applied).toEqual([
			'read',
			EventTypes.RowStateChanged,
			EventTypes.PlanResolved,
			EventTypes.RowStateChanged,
		]);
	});

	it('a second read while one waits joins the same hand-off', () => {
		const p = page();
		p.read(gone);
		p.read({ plans: [plan(4, 'resolved'), plan(5)] }, 'second');
		expect(p.applied).toEqual([]);
		p.handOff.receive([msg(EventTypes.RowStateChanged, { row_state: row('plan_resolving', { plan_id: 5 }) })]);
		expect(p.applied).toEqual(['read', 'second', EventTypes.RowStateChanged]);
	});

	it('a war read that ends the war holding the row waits; another war’s does not', () => {
		const held = { plans: [], rowState: row('await_battle_cost', { war_id: 2 }) };
		const p = page(held);
		p.read({ endsWar: war(2) });
		expect(p.applied).toEqual([]);
		p.handOff.receive([next]);
		expect(p.applied).toEqual(['read', EventTypes.RowStateChanged]);

		const other = page(held);
		other.read({ endsWar: war(1) });
		expect(other.applied).toEqual(['read']);
	});

	it('the same for a war holding the row for a claim, which the row state names instead', () => {
		const held = { plans: [], rowState: row('await_surrender_claim', { claim_id: 8 }) };
		const p = page(held);
		p.read({ endsWar: war(2, 8) });
		expect(p.applied).toEqual([]);

		const other = page(held);
		other.read({ endsWar: war(1, 7) });
		expect(other.applied).toEqual(['read']);
	});

	it('a row state naming another claim of the war that ended is the old step’s, and does not release the read', () => {
		// Two claimants: the first one's take sent a row state naming the other's claim, and it was still on
		// its way when the other's own read found the war over.
		const p = page({ plans: [], rowState: row('await_surrender_claim', { claim_id: 8 }) });
		p.read({ endsWar: war(2, 8, 9) });
		p.handOff.receive([msg(EventTypes.RowStateChanged, { row_state: row('await_surrender_claim', { claim_id: 9 }) })]);
		expect(p.applied, 'held for the row state of the next step').toEqual([]);
		p.handOff.receive([next]);
		expect(p.applied).toEqual(['read', EventTypes.RowStateChanged, EventTypes.RowStateChanged]);

		// Nor does one naming the war itself (it held the row for its cost, and then for its claims).
		const cost = page({ plans: [], rowState: row('await_battle_cost', { war_id: 2 }) });
		cost.read({ endsWar: war(2, 8) });
		cost.handOff.receive([
			msg(EventTypes.RowStateChanged, { row_state: row('await_surrender_claim', { claim_id: 8 }) }),
		]);
		expect(cost.applied).toEqual([]);

		// A claim of another war is no part of it.
		const other = page({ plans: [], rowState: row('await_surrender_claim', { claim_id: 8 }) });
		other.read({ endsWar: war(2, 8) });
		other.handOff.receive([
			msg(EventTypes.RowStateChanged, { row_state: row('await_surrender_claim', { claim_id: 5 }) }),
		]);
		expect(other.applied).toEqual(['read', EventTypes.RowStateChanged]);
	});

	it('a war read held and let go by the next claim is a new step: that claim is the other war’s', () => {
		// The claim the row state names is taken, its war ends, and the row state names a claim of another war:
		// claim to claim reads as one panel, but this one is leaving.
		const p = page({ plans: [], rowState: row('await_surrender_claim', { claim_id: 8 }) });
		p.read({ endsWar: war(2, 8) });
		p.handOff.receive([msg(EventTypes.RowStateChanged, { row_state: row('await_surrender_claim', { claim_id: 5 }) })]);
		expect(p.applied).toEqual(['read', EventTypes.RowStateChanged]);
		expect(p.newSteps()).toBe(1);
		// With no war ending, the next claim keeps the claimants' place.
		const same = page({ plans: [], rowState: row('await_surrender_claim', { claim_id: 8 }) });
		same.handOff.receive([
			msg(EventTypes.RowStateChanged, { row_state: row('await_surrender_claim', { claim_id: 5 }) }),
		]);
		expect(same.newSteps()).toBe(0);
	});

	it('a war read that lands after the frame, dropping the war the row was held on, is a new step', () => {
		// The row state has already moved to the other war's claim, which reads as the same panel.
		const p = page({ plans: [], rowState: row('await_surrender_claim', { claim_id: 8 }) });
		p.handOff.receive([msg(EventTypes.RowStateChanged, { row_state: row('await_surrender_claim', { claim_id: 5 }) })]);
		expect(p.newSteps()).toBe(0);
		p.read({ dropsClaims: [9] });
		p.read({});
		expect(p.newSteps(), 'another war leaving takes nothing from anyone choosing').toBe(0);
		p.read({ dropsClaims: [8] });
		expect(p.applied).toEqual([EventTypes.RowStateChanged, 'read', 'read', 'read']);
		expect(p.newSteps()).toBe(1);
	});

	// The war's list and its panel each read the war a move ended, and either can answer well after it.
	it('the move’s frame has opened the new step: a war read that answers later leaves the player where they are', () => {
		const p = page({ plans: [], rowState: row('await_surrender_claim', { claim_id: 8 }) });
		p.handOff.receive([msg(EventTypes.RowStateChanged, { row_state: row('scene_setting') })]);
		expect(p.newSteps()).toBe(1);
		p.read({ dropsClaims: [8] });
		expect(p.newSteps()).toBe(1);
	});

	it('one war read has opened the new step: the other, answering later, leaves the player where they are', () => {
		const p = page({ plans: [], rowState: row('await_surrender_claim', { claim_id: 8 }) });
		p.handOff.receive([msg(EventTypes.RowStateChanged, { row_state: row('await_surrender_claim', { claim_id: 5 }) })]);
		p.read({ dropsClaims: [8] });
		expect(p.newSteps()).toBe(1);
		p.read({ dropsClaims: [8] });
		expect(p.newSteps()).toBe(1);
	});

	it('a claimant choosing in a war that stays keeps their place, whichever way round the war read lands', () => {
		// The read lands first and is held for the row state.
		const before = page({ plans: [], rowState: row('await_surrender_claim', { claim_id: 8 }) });
		before.read({ endsWar: war(2, 8), dropsClaims: [8], keepsPlace: true });
		before.handOff.receive([
			msg(EventTypes.RowStateChanged, { row_state: row('await_surrender_claim', { claim_id: 5 }) }),
		]);
		expect(before.applied).toEqual(['read', EventTypes.RowStateChanged]);
		expect(before.newSteps()).toBe(0);
		// The row state lands first.
		const after = page({ plans: [], rowState: row('await_surrender_claim', { claim_id: 8 }) });
		after.handOff.receive([
			msg(EventTypes.RowStateChanged, { row_state: row('await_surrender_claim', { claim_id: 5 }) }),
		]);
		after.read({ dropsClaims: [8], keepsPlace: true });
		expect(after.newSteps()).toBe(0);
	});

	it('nothing waits outside the Main Event', () => {
		const p = page({ phase: 'shake_up' });
		p.read(gone);
		expect(p.applied).toEqual(['read']);
	});
});

// A delay vote closes in several messages ahead of its row state: the faces turned up, the plan given its row. Until
// the row state says what comes next, the table is on the vote.
describe('a delay vote closing', () => {
	const voting = { rowState: row('await_delay_reveal', { plan_id: 4 }), plans: [plan(4, 'pending')] };
	const placed = msg(EventTypes.PlanPrepared, { plan: { id: 4, row_number: 6 } });

	it('the vote closing in one frame takes the vote and its row state together: the table never sits between', () => {
		const h = moving({ ...voting });
		h.handOff.receive([
			placed,
			msg(EventTypes.PlanResolving),
			msg(EventTypes.RowStateChanged, { row_state: row('scene_setting') }),
		]);
		expect(h.applied).toEqual([EventTypes.PlanPrepared, EventTypes.PlanResolving, EventTypes.RowStateChanged]);
		expect(h.newSteps, 'the vote has gone').toHaveLength(1);
	});

	it('a read that finds the vote closed waits for the row state; one that finds it open does not', () => {
		const applied: string[] = [];
		const state = view(voting);
		const handOff = createHandOff({
			view: () => state,
			apply: (m) => applied.push(m.type),
			after: () => () => {},
		});
		handOff.read({ endsVote: 4, apply: () => applied.push('faces') });
		expect(applied).toEqual([]);
		// The row state of the same vote with one face fewer to wait for, sent earlier, is the vote's own.
		handOff.receive([msg(EventTypes.RowStateChanged, { row_state: row('await_delay_reveal', { plan_id: 4 }) })]);
		expect(applied).toEqual([]);
		handOff.receive([msg(EventTypes.RowStateChanged, { row_state: row('scene_setting') })]);
		expect(applied).toEqual(['faces', EventTypes.RowStateChanged, EventTypes.RowStateChanged]);

		const open = createHandOff({ view: () => state, apply: () => {}, after: () => () => {} });
		open.read({ apply: () => applied.push('still open') });
		expect(applied.at(-1)).toBe('still open');
	});

	it('a vote read when no vote is on screen has nothing to wait for', () => {
		const handOff = createHandOff({
			view: () => view({ rowState: row('liaise_resolving', { plan_id: 4 }) }),
			apply: () => {},
			after: () => () => {},
		});
		const applied: string[] = [];
		handOff.read({ endsVote: 4, apply: () => applied.push('faces') });
		expect(applied).toEqual(['faces']);
	});
});

// A row state that opens a war's hold draws the war's panel from reads the page makes apart: the page reads them
// first, and the old step stays until they are in.
describe('createHandOff: a row state read ahead', () => {
	const hold = msg(EventTypes.RowStateChanged, { row_state: row('await_battle_cost', { war_id: 2 }) });
	const calm = msg(EventTypes.RowStateChanged, { row_state: row('scene_setting') });

	/** A page on its preparation step. `readAhead` is asked once per row state; answer each by hand. */
	function page(wanted: (rs: RowState) => boolean = (rs) => rs.kind === 'await_battle_cost') {
		const applied: string[] = [];
		const asked: RowState[] = [];
		/** The messages each read ahead was asked with. */
		const told: string[][] = [];
		const answers: Array<(write: AheadWrite | null) => void> = [];
		const failures: Array<() => void> = [];
		let cap: (() => void) | null = null;
		let timed = 0;
		const handOff = createHandOff({
			view: () => view({ rowState: row('post_scene_action'), plans: [] }),
			apply: (m) => applied.push(m.type),
			after: (_ms, fn) => {
				timed++;
				cap = fn;
				return () => (cap = null);
			},
			readAhead: (rs, frame) => {
				if (!wanted(rs)) return null;
				asked.push(rs);
				told.push((frame ?? []).map((m) => m.type));
				return new Promise((resolve, reject) => {
					answers.push(resolve);
					failures.push(() => reject(new Error('down')));
				});
			},
		});
		return { handOff, applied, asked, told, answers, failures, cap: () => cap, timed: () => timed };
	}
	const settled = () => new Promise<void>((r) => setTimeout(r, 0));

	it('holds the row state, and what came before it, until the read is in, then applies the read with them', async () => {
		const p = page();
		p.handOff.receive([msg(EventTypes.FocusChanged), hold]);
		expect(p.asked).toHaveLength(1);
		expect(p.applied).toEqual([]);
		p.answers[0](() => p.applied.push('wars'));
		await settled();
		expect(p.applied).toEqual(['wars', EventTypes.FocusChanged, EventTypes.RowStateChanged]);
		expect(p.cap(), 'the cap is called off').toBeNull();
	});

	it('a frame through two row states reads ahead for the last, not the first', () => {
		const through = page();
		through.handOff.receive([hold, calm]);
		expect(through.asked, 'it ends on a calm row state: nothing to read').toEqual([]);
		expect(through.applied).toEqual([EventTypes.RowStateChanged, EventTypes.RowStateChanged]);

		const opening = page();
		opening.handOff.receive([calm, hold]);
		expect(opening.asked).toHaveLength(1);
		expect(opening.applied, 'the whole frame waits for the wars').toEqual([]);
	});

	it('a row state that needs no read goes straight through, as before', () => {
		const p = page();
		p.handOff.receive([calm]);
		expect(p.asked).toEqual([]);
		expect(p.applied).toEqual([EventTypes.RowStateChanged]);
	});

	it('lets go when the read fails, with nothing written', async () => {
		const p = page();
		p.handOff.receive([hold]);
		p.failures[0]();
		await settled();
		expect(p.applied).toEqual([EventTypes.RowStateChanged]);
	});

	it('lets go at the cap when the read never answers, and a late answer is still written', async () => {
		const p = page();
		p.handOff.receive([hold]);
		expect(p.applied).toEqual([]);
		p.cap()!();
		expect(p.applied).toEqual([EventTypes.RowStateChanged]);
		// The screen is waiting for it: written when it comes, marked late, though it lets nothing go and holds
		// nothing up again.
		p.answers[0]((late) => p.applied.push(late ? 'wars, late' : 'wars'));
		await settled();
		expect(p.applied).toEqual([EventTypes.RowStateChanged, 'wars, late']);
		expect(p.cap(), 'no new wait').toBeNull();
		p.handOff.receive([calm]);
		expect(p.applied).toHaveLength(3);
	});

	// A move with no row state of its own waits behind a read, and its news must be read for by the row state
	// that follows: the page is told of every message not yet drawn, not only the last frame's.
	it('what a later row state is read ahead for includes the messages still held', () => {
		const p = page();
		p.handOff.receive([hold]);
		p.handOff.receive([msg('war.peace_proposed')]);
		p.handOff.receive([msg(EventTypes.RowStateChanged, { row_state: row('await_battle_cost', { war_id: 3 }) })]);
		expect(p.told.at(-1)).toEqual([EventTypes.RowStateChanged, 'war.peace_proposed', EventTypes.RowStateChanged]);
	});

	// However often moves arrive, no step waits longer than the cap: it is timed from the first frame held.
	it('one cap, from the first frame held: later frames do not restart it, and it lets them all go', () => {
		const p = page();
		p.handOff.receive([hold]);
		p.handOff.receive([
			msg('second'),
			msg(EventTypes.RowStateChanged, { row_state: row('await_battle_cost', { war_id: 3 }) }),
		]);
		p.handOff.receive([msg('third')]);
		expect(p.asked, 'two reads out').toHaveLength(2);
		expect(p.timed(), 'one timer').toBe(1);
		p.cap()!();
		expect(p.applied).toEqual([EventTypes.RowStateChanged, 'second', EventTypes.RowStateChanged, 'third']);
	});

	it('a late answer is not written once the page is gone', async () => {
		const p = page();
		p.handOff.receive([hold]);
		p.handOff.destroy();
		p.answers[0](() => p.applied.push('wars'));
		await settled();
		expect(p.applied).toEqual([]);
	});

	it('a resync drops what waits for a read ahead, since it brings the row state and the read; anything else it flushes', async () => {
		const p = page();
		p.handOff.receive([msg(EventTypes.FocusChanged), hold]);
		p.handOff.supersede();
		expect(p.applied, 'nothing is put on screen without the wars').toEqual([]);
		expect(p.cap(), 'the cap is called off').toBeNull();
		p.answers[0](() => p.applied.push('wars'));
		await settled();
		expect(p.applied, 'the late answer is still written, and lets nothing go').toEqual(['wars']);

		// Held for a row state, not for a read: flushed, as before.
		const plain = harness();
		plain.handOff.receive([resolved]);
		plain.handOff.supersede();
		expect(plain.applied).toEqual([EventTypes.PlanResolved]);
	});

	it('once a read ahead has answered, a resync flushes what waits for a row state: it is no longer waiting for a read', async () => {
		const p = page();
		p.handOff.receive([hold]);
		p.answers[0](() => p.applied.push('wars'));
		await settled();
		expect(p.applied).toEqual(['wars', EventTypes.RowStateChanged]);
		// Held now for a row state, not for a read.
		p.handOff.read({ plans: [plan(5)], apply: () => p.applied.push('read') });
		expect(p.applied).toHaveLength(2);
		p.handOff.supersede();
		expect(p.applied.slice(2), 'applied, not dropped').toEqual(['read']);
	});

	it('a newer row state that needs no read waits its turn behind the one that does, and never releases it', async () => {
		const p = page();
		p.handOff.receive([hold]);
		p.handOff.receive([calm, msg(EventTypes.FocusChanged)]);
		expect(p.applied).toEqual([]);
		p.answers[0](() => p.applied.push('wars'));
		await settled();
		expect(p.applied).toEqual([
			'wars',
			EventTypes.RowStateChanged,
			EventTypes.RowStateChanged,
			EventTypes.FocusChanged,
		]);
		expect(p.cap(), 'the cap is called off').toBeNull();
	});

	// Nothing goes while any frame's read is out: each way two and three frames can need a read, answered in
	// each order, each answer good, failed or never coming.
	const answerOrders = (n: number[]): number[][] =>
		n.length < 2 ? [n] : n.flatMap((x) => answerOrders(n.filter((y) => y !== x)).map((rest) => [x, ...rest]));
	const outcomes = (n: number): string[][] =>
		n === 0 ? [[]] : outcomes(n - 1).flatMap((rest) => ['good', 'failed', 'never'].map((o) => [o, ...rest]));
	const cases = [2, 3].flatMap((count) =>
		Array.from({ length: 2 ** count }, (_, mask) =>
			Array.from({ length: count }, (_, i) => ((mask >> i) & 1) === 1),
		).flatMap((reads) => {
			const reading = reads.flatMap((needs, i) => (needs ? [i] : []));
			return answerOrders(reading).flatMap((order) =>
				outcomes(order.length).map((how) => ({
					name: `${reads.map((r) => (r ? 'reads' : 'none')).join(', ')}: ${order.map((i, k) => `${i} ${how[k]}`).join(', ') || 'no answers'}`,
					reads,
					order,
					how,
				})),
			);
		}),
	);

	it.each(cases)('$name', async ({ reads, order, how }) => {
		const p = page();
		const frame = (i: number) => [
			msg(`frame-${i}`),
			reads[i] ? msg(EventTypes.RowStateChanged, { row_state: row('await_battle_cost', { war_id: i }) }) : calm,
		];
		reads.forEach((_, i) => p.handOff.receive(frame(i)));
		const answered = new Set<number>();
		/** What the page has heard: what each read wrote, and each frame's own mark. */
		const heard = () => p.applied.filter((a) => a !== EventTypes.RowStateChanged);
		const marks = reads.map((_, i) => `frame-${i}`);
		/** The frames ahead of the first that needs a read: they never wait. */
		const before = marks.slice(0, reads.indexOf(true) < 0 ? marks.length : reads.indexOf(true));
		const wrote: string[] = [];
		const released = () => [...before, ...wrote, ...marks.slice(before.length)];
		/** Until every read asked is in, only those; then what was written, and the rest in their order. */
		const due = () => (reads.every((needs, i) => !needs || answered.has(i)) ? released() : before);
		expect(heard(), 'before any answer').toEqual(due());
		for (const [k, i] of order.entries()) {
			if (how[k] === 'never') continue;
			const asked = reads.slice(0, i).filter(Boolean).length;
			answered.add(i);
			if (how[k] === 'good') {
				wrote.push(`wars-${i}`);
				p.answers[asked](() => p.applied.push(`wars-${i}`));
			} else p.failures[asked]();
			await settled();
			expect(heard(), `after frame ${i}'s answer`).toEqual(due());
		}
		// The cap lets go of whatever is left, in order.
		p.cap()?.();
		expect(heard(), 'after the cap').toEqual(released());
		expect(p.cap(), 'the cap is called off').toBeNull();
		let free = false;
		void p.handOff.idle().then(() => (free = true));
		await settled();
		expect(free, 'nothing is left waiting').toBe(true);
	});

	it('idle: at once with nothing held; else once the reads are in, have failed, or are given up', async () => {
		const free = async (p: ReturnType<typeof page>) => {
			let done = false;
			void p.handOff.idle().then(() => (done = true));
			await settled();
			return () => done;
		};
		expect((await free(page()))()).toBe(true);
		const ends: Array<[string, (p: ReturnType<typeof page>) => void]> = [
			['the read answers', (p) => p.answers[0](null)],
			['the read fails', (p) => p.failures[0]()],
			['the cap', (p) => p.cap()!()],
			['a resync', (p) => p.handOff.supersede()],
			['the page going', (p) => p.handOff.destroy()],
		];
		for (const [name, end] of ends) {
			const p = page();
			p.handOff.receive([hold]);
			const done = await free(p);
			expect(done(), `${name}: busy while it waits`).toBe(false);
			end(p);
			await settled();
			expect(done(), name).toBe(true);
		}
	});

	it('a war read that answers while a frame waits for its wars goes in behind it; any other read goes at once', async () => {
		const p = page();
		p.handOff.receive([hold]);
		p.handOff.read({ war: true, apply: () => p.applied.push('war read') });
		p.handOff.read({ apply: () => p.applied.push('other read') });
		expect(p.applied).toEqual(['other read']);
		p.answers[0](() => p.applied.push('wars'));
		await settled();
		expect(p.applied).toEqual(['other read', 'wars', EventTypes.RowStateChanged, 'war read']);
	});

	it('a read that takes a step away goes behind the frame on its way whose row state has replaced it', async () => {
		const p = page();
		p.handOff.receive([hold]);
		p.handOff.read({ plans: [plan(5)], apply: () => p.applied.push('plans read') });
		expect(p.applied).toEqual([]);
		p.answers[0](() => p.applied.push('wars'));
		await settled();
		expect(p.applied).toEqual(['wars', EventTypes.RowStateChanged, 'plans read']);
	});

	it('chat passes while it waits, and a flush from outside lets go at once', async () => {
		const p = page();
		p.handOff.receive([hold]);
		p.handOff.receive([post]);
		expect(p.applied).toEqual([EventTypes.ScenePostCreated]);
		p.handOff.flush();
		expect(p.applied).toEqual([EventTypes.ScenePostCreated, EventTypes.RowStateChanged]);
		p.answers[0](() => p.applied.push('wars'));
		await settled();
		expect(p.applied).toEqual([EventTypes.ScenePostCreated, EventTypes.RowStateChanged, 'wars']);
	});

	it('within: the read’s write if it answers in time; nothing from one that does not, and its write still made late', async () => {
		const timers: Array<{ ms: number; fn: () => void; cancelled: boolean }> = [];
		const after = (ms: number, fn: () => void) => {
			const t = { ms, fn, cancelled: false };
			timers.push(t);
			return () => (t.cancelled = true);
		};
		const wrote: string[] = [];

		let answer!: (w: AheadWrite | null) => void;
		const inTime = within(new Promise((r) => (answer = r)), 3000, after);
		answer((isLate) => wrote.push(isLate ? 'marked late' : 'in time'));
		const write = await inTime;
		write!();
		expect(wrote).toEqual(['in time']);
		expect(timers[0].cancelled, 'the timer is called off').toBe(true);

		let slow!: (w: AheadWrite | null) => void;
		const late = within(new Promise((r) => (slow = r)), 3000, after);
		timers[1].fn();
		expect(await late, 'nothing held up').toBeNull();
		slow((isLate) => wrote.push(isLate ? 'late' : 'not marked'));
		await settled();
		expect(wrote).toEqual(['in time', 'late']);

		let fail!: () => void;
		const failed = within(new Promise((_, reject) => (fail = () => reject(new Error('down')))), 3000, after);
		fail();
		expect(await failed).toBeNull();
	});

	it('a row state that a held read says is the old step’s is not asked about', () => {
		const p = page();
		const applied: string[] = [];
		const handOff = createHandOff({
			view: () => view({ rowState: row('await_battle_cost', { war_id: 2 }), plans: [] }),
			apply: (m) => applied.push(m.type),
			after: () => () => {},
			readAhead: (rs) => {
				p.asked.push(rs);
				return new Promise(() => {});
			},
		});
		handOff.read({ endsWar: war(2), apply: () => applied.push('read') });
		handOff.receive([hold]);
		expect(p.asked).toEqual([]);
		expect(applied).toEqual([]);
	});
});

// The war reads are made by the components that draw the war, so each keeps its own order.
describe('inSendOrder', () => {
	/** One war holding the row, read by a reader whose writes pass through a real gate. */
	function reader() {
		const state = view({ plans: [], rowState: row('await_battle_cost', { war_id: 2 }) });
		const written: string[] = [];
		const caps: Array<() => void> = [];
		const handOff = createHandOff({
			view: () => state,
			apply: () => {},
			after: (_ms, fn) => {
				caps.push(fn);
				return () => {};
			},
		});
		const send = inSendOrder(handOff.read);
		/** Sends a read; call what it returns with the answer, when it comes. */
		const read = () => {
			const land = send();
			return (name: string, endsWar?: StepRead['endsWar']) => land({ endsWar, apply: () => written.push(name) });
		};
		const runOut = () => caps.splice(0).forEach((fn) => fn());
		return { read, written, runOut, waits: () => caps.length };
	}

	it('a held answer does not land over a newer one already on the page', () => {
		const r = reader();
		r.read()('older, war over', war(2)); // would take the war: waits
		r.read()('a failed read');
		r.read()('the list again');
		r.runOut();

		expect(r.written).toEqual(['a failed read', 'the list again']);
	});

	it('a failed read is no answer: an older good one, still out, lands after it', () => {
		const written: string[] = [];
		const send = inSendOrder((read) => read.apply());
		const older = send();
		const newer = send();
		newer({ failed: true, apply: () => written.push('the failure') });
		older({ apply: () => written.push('the older answer') });
		expect(written).toEqual(['the failure', 'the older answer']);
		// One sent after a good answer has landed does not bring its failure back.
		const later = send();
		const last = send();
		last({ apply: () => written.push('newest') });
		later({ failed: true, apply: () => written.push('a late failure') });
		expect(written.slice(2)).toEqual(['newest']);
	});

	it('a held answer still lands while the newer read is out', () => {
		const r = reader();
		r.read()('war over', war(2));
		r.read(); // sent, not answered
		r.runOut();

		expect(r.written).toEqual(['war over']);
	});

	it('an older answer arriving late starts no wait', () => {
		const r = reader();
		const older = r.read();
		r.read()('newer');
		older('older, war over', war(2));

		expect(r.written).toEqual(['newer']);
		expect(r.waits()).toBe(0);
	});
});
