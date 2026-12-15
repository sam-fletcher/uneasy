import { describe, expect, it } from 'vitest';
import {
	createHandOff,
	HAND_OFF_MAX_MS,
	inSendOrder,
	takesStepAway,
	within,
	type HandOffView,
	type StepRead,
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

describe('takesStepAway', () => {
	const takes = (m: WSMessage, over: Partial<HandOffView> = {}) => takesStepAway(m, view(over));

	it('a turn scene ending takes the scene on screen, and no other', () => {
		const ended = msg(EventTypes.SceneEnded, { scene_id: 9 });
		expect(takes(ended, { turnSceneID: 9 })).toBe(true);
		expect(takes(ended, { turnSceneID: 8 })).toBe(false);
		expect(takes(ended)).toBe(false); // a plan's own scene draws no step
	});

	it('a plan resolving takes its card; one with no card on screen takes nothing', () => {
		expect(takes(resolved)).toBe(true);
		expect(takes(msg(EventTypes.PlanResolved, { plan_id: 5 }))).toBe(false); // fell through at a delay vote
	});

	it('the end of a turn takes the preparation step, only from that step', () => {
		for (const type of [EventTypes.PlanPrepared, EventTypes.AssetRefreshed, EventTypes.FocusChanged]) {
			expect(takes(msg(type), { rowState: row('post_scene_action') }), type).toBe(true);
			expect(takes(msg(type), { rowState: row('scene_setting') }), type).toBe(false);
		}
	});

	it('a conscripted main character takes the chooser’s form, any other new asset does not', () => {
		const choosing = { rowState: row('await_main_character_choice') };
		const made = (mc: boolean) => msg(EventTypes.AssetCreated, { asset: { is_main_character: mc } });
		expect(takes(made(true), choosing)).toBe(true);
		expect(takes(made(false), choosing)).toBe(false);
		expect(takes(made(true))).toBe(false);
	});

	it('nothing is held outside the Main Event, which alone hands over by row state', () => {
		for (const phase of ['lobby', 'prologue', 'shake_up', 'ended', null]) {
			expect(takes(resolved, { phase })).toBe(false);
		}
	});
});

describe('createHandOff', () => {
	it('holds what takes the step away, and applies it with the row state, in order', () => {
		const h = harness();
		h.handOff.receive(resolved);
		h.handOff.receive(msg(EventTypes.PlanResolving));
		expect(h.applied).toEqual([]);
		h.handOff.receive(rowState);
		expect(h.applied).toEqual([EventTypes.PlanResolved, EventTypes.PlanResolving, EventTypes.RowStateChanged]);
		expect(h.live(), 'the cap is called off').toEqual([]);
	});

	it('two messages that each take the step away make one hand-off', () => {
		const h = harness(view({ turnSceneID: 9 }));
		h.handOff.receive(resolved);
		h.handOff.receive(msg(EventTypes.SceneEnded, { scene_id: 9 }));
		expect(h.applied).toEqual([]);
		expect(h.live()).toHaveLength(1);
		h.handOff.receive(rowState);
		expect(h.applied).toEqual([EventTypes.PlanResolved, EventTypes.SceneEnded, EventTypes.RowStateChanged]);
	});

	it('a row state with nothing held goes straight through', () => {
		const h = harness();
		h.handOff.receive(rowState);
		expect(h.applied).toEqual([EventTypes.RowStateChanged]);
		expect(h.timers).toEqual([]);
	});

	it('chat and presence pass a hand-off by', () => {
		const h = harness();
		h.handOff.receive(resolved);
		for (const type of [post, msg(EventTypes.TypingUpdate), msg(EventTypes.PresenceSnapshot)]) h.handOff.receive(type);
		expect(h.applied).toEqual([EventTypes.ScenePostCreated, EventTypes.TypingUpdate, EventTypes.PresenceSnapshot]);
	});

	it('a new phase releases it too: the last turn of the last row sends no row state', () => {
		const h = harness(view({ rowState: row('post_scene_action') }));
		h.handOff.receive(msg(EventTypes.FocusChanged));
		h.handOff.receive(msg(EventTypes.PhaseChanged));
		expect(h.applied).toEqual([EventTypes.FocusChanged, EventTypes.PhaseChanged]);
	});

	it('applies what it holds after the cap when no row state comes, counted from the first message', () => {
		const h = harness();
		h.handOff.receive(resolved);
		h.handOff.receive(msg(EventTypes.PlanUpdated));
		expect(h.live().map((t) => t.ms)).toEqual([HAND_OFF_MAX_MS]);
		h.live()[0].fn();
		expect(h.applied).toEqual([EventTypes.PlanResolved, EventTypes.PlanUpdated]);
		// And the next hand-off starts afresh.
		h.handOff.receive(resolved);
		expect(h.applied).toHaveLength(2);
	});

	it('flush applies what is held once, even when applying one of them flushes again', () => {
		const applied: string[] = [];
		const handOff = createHandOff({
			view: () => view(),
			apply: (m) => {
				applied.push(m.type);
				handOff.flush(); // a phase change re-reads the table, which flushes
			},
			after: () => () => {},
		});
		handOff.receive(resolved);
		handOff.receive(msg(EventTypes.PhaseChanged));
		expect(applied).toEqual([EventTypes.PlanResolved, EventTypes.PhaseChanged]);
	});

	it('a message that cannot be applied does not take the row state down with it', () => {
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
			handOff.receive(resolved);
			handOff.receive(rowState);
		} finally {
			console.error = error;
		}
		expect(applied).toEqual([EventTypes.RowStateChanged]);
	});

	it('tells the page of a new step once, after the whole hand-off is applied', () => {
		const h = harness();
		h.handOff.receive(rowState);
		expect(h.newSteps, 'nothing was held').toEqual([]);
		h.handOff.receive(resolved);
		h.handOff.receive(rowState);
		expect(h.newSteps).toEqual([3]);
		h.handOff.flush();
		expect(h.newSteps, 'nothing left to apply').toEqual([3]);
	});

	it('a conscripted main character is no new step: the others choosing keep their place', () => {
		const h = harness(view({ rowState: row('await_main_character_choice') }));
		h.handOff.receive(msg(EventTypes.AssetCreated, { asset: { is_main_character: true } }));
		h.handOff.receive(rowState);
		expect(h.applied).toEqual([EventTypes.AssetCreated, EventTypes.RowStateChanged]);
		expect(h.newSteps).toEqual([]);
	});

	it('destroy drops what is held and calls off the cap', () => {
		const h = harness();
		h.handOff.receive(resolved);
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
			view: () => state,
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
		p.handOff.receive(resolved);
		expect(p.applied).toEqual([]);
		p.handOff.receive(next);
		expect(p.applied).toEqual(['read', EventTypes.PlanResolved, EventTypes.RowStateChanged]);
		expect(p.cap(), 'the cap is called off').toBeNull();
		expect(p.newSteps()).toBe(1);
	});

	it('between the two messages: waits for the row state', () => {
		const p = page();
		p.handOff.receive(resolved);
		p.read(gone);
		expect(p.applied).toEqual([]);
		p.handOff.receive(next);
		expect(p.applied).toEqual([EventTypes.PlanResolved, 'read', EventTypes.RowStateChanged]);
	});

	it('after both: applied at once, there being nothing left to take', () => {
		const p = page();
		p.handOff.receive(resolved);
		p.handOff.receive(next);
		p.read(gone);
		expect(p.applied).toEqual([EventTypes.PlanResolved, EventTypes.RowStateChanged, 'read']);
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
		p.handOff.receive(msg(EventTypes.PlanUpdated));
		p.handOff.receive(post);
		expect(p.applied, 'chat passes').toEqual([EventTypes.ScenePostCreated]);
		p.handOff.receive(next);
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
		p.handOff.receive(resolved);
		p.read({ plans: [plan(4)] }, 'second');
		expect(p.applied).toEqual(['read', 'second']);
	});

	it('a scene read the same: the scene stays until the row state', () => {
		const p = page({ plans: [], turnSceneID: 9, rowState: row('scene_active', { scene_id: 9 }) });
		p.read({ turnSceneID: null });
		expect(p.applied).toEqual([]);
		p.handOff.receive(next);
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
		p.handOff.receive(msg(EventTypes.RowStateChanged, { row_state: row('plan_resolving', { plan_id: 4 }) }));
		expect(p.applied).toEqual([]);
		p.handOff.receive(resolved);
		p.handOff.receive(next);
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
		p.handOff.receive(msg(EventTypes.RowStateChanged, { row_state: row('plan_resolving', { plan_id: 5 }) }));
		expect(p.applied).toEqual(['read', 'second', EventTypes.RowStateChanged]);
	});

	it('a war read that ends the war holding the row waits; another war’s does not', () => {
		const held = { plans: [], rowState: row('await_battle_cost', { war_id: 2 }) };
		const p = page(held);
		p.read({ endsWar: war(2) });
		expect(p.applied).toEqual([]);
		p.handOff.receive(next);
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
		p.handOff.receive(msg(EventTypes.RowStateChanged, { row_state: row('await_surrender_claim', { claim_id: 9 }) }));
		expect(p.applied, 'held for the row state of the next step').toEqual([]);
		p.handOff.receive(next);
		expect(p.applied).toEqual(['read', EventTypes.RowStateChanged, EventTypes.RowStateChanged]);

		// Nor does one naming the war itself (it held the row for its cost, and then for its claims).
		const cost = page({ plans: [], rowState: row('await_battle_cost', { war_id: 2 }) });
		cost.read({ endsWar: war(2, 8) });
		cost.handOff.receive(msg(EventTypes.RowStateChanged, { row_state: row('await_surrender_claim', { claim_id: 8 }) }));
		expect(cost.applied).toEqual([]);

		// A claim of another war is no part of it.
		const other = page({ plans: [], rowState: row('await_surrender_claim', { claim_id: 8 }) });
		other.read({ endsWar: war(2, 8) });
		other.handOff.receive(
			msg(EventTypes.RowStateChanged, { row_state: row('await_surrender_claim', { claim_id: 5 }) }),
		);
		expect(other.applied).toEqual(['read', EventTypes.RowStateChanged]);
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

	it('the plan being given its row takes the vote away; another plan’s preparation does not', () => {
		expect(takesStepAway(placed, view(voting))).toBe(true);
		expect(takesStepAway(msg(EventTypes.PlanPrepared, { plan: { id: 5, row_number: 6 } }), view(voting))).toBe(false);
		// Declared with no row yet (a re-broadcast of the plan as it stood) is no placement.
		expect(takesStepAway(msg(EventTypes.PlanPrepared, { plan: { id: 4, row_number: null } }), view(voting))).toBe(
			false,
		);
		expect(takesStepAway(placed, view({ ...voting, rowState: row('plan_resolving', { plan_id: 4 }) }))).toBe(false);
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
		handOff.receive(msg(EventTypes.RowStateChanged, { row_state: row('await_delay_reveal', { plan_id: 4 }) }));
		expect(applied).toEqual([]);
		handOff.receive(msg(EventTypes.RowStateChanged, { row_state: row('scene_setting') }));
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
		const answers: Array<(write: (() => void) | null) => void> = [];
		const failures: Array<() => void> = [];
		let cap: (() => void) | null = null;
		const handOff = createHandOff({
			view: () => view({ rowState: row('post_scene_action'), plans: [] }),
			apply: (m) => applied.push(m.type),
			after: (_ms, fn) => {
				cap = fn;
				return () => (cap = null);
			},
			readAhead: (rs) => {
				if (!wanted(rs)) return null;
				asked.push(rs);
				return new Promise((resolve, reject) => {
					answers.push(resolve);
					failures.push(() => reject(new Error('down')));
				});
			},
		});
		return { handOff, applied, asked, answers, failures, cap: () => cap };
	}
	const settled = () => new Promise<void>((r) => setTimeout(r, 0));

	it('holds the row state, and what came before it, until the read is in, then applies the read with them', async () => {
		const p = page();
		p.handOff.receive(msg(EventTypes.FocusChanged));
		p.handOff.receive(hold);
		expect(p.asked).toHaveLength(1);
		expect(p.applied).toEqual([]);
		p.answers[0](() => p.applied.push('wars'));
		await settled();
		expect(p.applied).toEqual(['wars', EventTypes.FocusChanged, EventTypes.RowStateChanged]);
		expect(p.cap(), 'the cap is called off').toBeNull();
	});

	it('a row state that needs no read goes straight through, as before', () => {
		const p = page();
		p.handOff.receive(calm);
		expect(p.asked).toEqual([]);
		expect(p.applied).toEqual([EventTypes.RowStateChanged]);
	});

	it('lets go when the read fails, with nothing written', async () => {
		const p = page();
		p.handOff.receive(hold);
		p.failures[0]();
		await settled();
		expect(p.applied).toEqual([EventTypes.RowStateChanged]);
	});

	it('lets go at the cap when the read never answers, and a late answer is still written', async () => {
		const p = page();
		p.handOff.receive(hold);
		expect(p.applied).toEqual([]);
		p.cap()!();
		expect(p.applied).toEqual([EventTypes.RowStateChanged]);
		// The screen is waiting for it: written when it comes, though it lets nothing go.
		p.answers[0](() => p.applied.push('wars'));
		await settled();
		expect(p.applied).toEqual([EventTypes.RowStateChanged, 'wars']);
	});

	it('a late answer is not written once the page is gone', async () => {
		const p = page();
		p.handOff.receive(hold);
		p.handOff.destroy();
		p.answers[0](() => p.applied.push('wars'));
		await settled();
		expect(p.applied).toEqual([]);
	});

	it('a resync drops what waits for a read ahead, since it brings the row state and the read; anything else it flushes', async () => {
		const p = page();
		p.handOff.receive(msg(EventTypes.FocusChanged));
		p.handOff.receive(hold);
		p.handOff.supersede();
		expect(p.applied, 'nothing is put on screen without the wars').toEqual([]);
		expect(p.cap(), 'the cap is called off').toBeNull();
		p.answers[0](() => p.applied.push('wars'));
		await settled();
		expect(p.applied, 'the late answer is still written, and lets nothing go').toEqual(['wars']);

		// Held for a row state, not for a read: flushed, as before.
		const plain = harness();
		plain.handOff.receive(resolved);
		plain.handOff.supersede();
		expect(plain.applied).toEqual([EventTypes.PlanResolved]);
	});

	it('once a read ahead has answered, a resync flushes what waits for a row state: it is no longer waiting for a read', async () => {
		const p = page();
		p.handOff.receive(hold);
		p.answers[0](() => p.applied.push('wars'));
		await settled();
		expect(p.applied).toEqual(['wars', EventTypes.RowStateChanged]);
		// Held now for a row state, not for a read.
		p.handOff.receive(msg(EventTypes.FocusChanged));
		expect(p.applied).toHaveLength(2);
		p.handOff.supersede();
		expect(p.applied.slice(2), 'applied, not dropped').toEqual([EventTypes.FocusChanged]);
	});

	it('a newer row state that needs no read ends the wait; the older read is still written when it answers', async () => {
		const p = page();
		p.handOff.receive(hold);
		p.handOff.receive(calm);
		expect(p.applied).toEqual([EventTypes.RowStateChanged, EventTypes.RowStateChanged]);
		p.answers[0](() => p.applied.push('wars'));
		await settled();
		expect(p.applied).toEqual([EventTypes.RowStateChanged, EventTypes.RowStateChanged, 'wars']);
	});

	it('a newer row state that needs its own read waits for that one, not the older', async () => {
		const p = page();
		p.handOff.receive(hold);
		p.handOff.receive(msg(EventTypes.RowStateChanged, { row_state: row('await_battle_cost', { war_id: 3 }) }));
		expect(p.asked).toHaveLength(2);
		p.answers[0](() => p.applied.push('older wars'));
		await settled();
		expect(p.applied, 'the older answer is written but is not the wait').toEqual(['older wars']);
		p.answers[1](() => p.applied.push('newer wars'));
		await settled();
		expect(p.applied).toEqual(['older wars', 'newer wars', EventTypes.RowStateChanged, EventTypes.RowStateChanged]);
	});

	it('chat passes while it waits, and a flush from outside lets go at once', async () => {
		const p = page();
		p.handOff.receive(hold);
		p.handOff.receive(post);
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

		let answer!: (w: (() => void) | null) => void;
		const inTime = within(new Promise((r) => (answer = r)), 3000, after);
		answer(() => wrote.push('in time'));
		const write = await inTime;
		write!();
		expect(wrote).toEqual(['in time']);
		expect(timers[0].cancelled, 'the timer is called off').toBe(true);

		let slow!: (w: (() => void) | null) => void;
		const late = within(new Promise((r) => (slow = r)), 3000, after);
		timers[1].fn();
		expect(await late, 'nothing held up').toBeNull();
		slow(() => wrote.push('late'));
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
		handOff.receive(hold);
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

	it('a held answer does not land over a newer one already on the page, a failure among them', () => {
		const r = reader();
		r.read()('older, war over', war(2)); // would take the war: waits
		r.read()('a failed read');
		r.read()('the list again');
		r.runOut();

		expect(r.written).toEqual(['a failed read', 'the list again']);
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
