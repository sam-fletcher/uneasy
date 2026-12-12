import { describe, expect, it } from 'vitest';
import { createHandOff, HAND_OFF_MAX_MS, takesStepAway, type HandOffView } from './handOff.js';
import { EventTypes, type WSMessage } from './ws.js';

const msg = (type: string, payload: Record<string, unknown> = {}): WSMessage => ({ type, payload });
const rowState = msg(EventTypes.RowStateChanged);
const resolved = msg(EventTypes.PlanResolved, { plan_id: 4 });
const post = msg(EventTypes.ScenePostCreated);

const view = (over: Partial<HandOffView> = {}): HandOffView => ({
	phase: 'main_event',
	rowKind: 'plan_resolving',
	turnSceneID: null,
	isResolving: (id) => id === 4,
	...over,
});

/** A hand-off with a hand-cranked timer. `applied` is the order the page heard things in. */
function harness(v: HandOffView = view()) {
	const applied: string[] = [];
	const held: string[] = [];
	/** How much had been applied each time the page was told of a new step. */
	const newSteps: number[] = [];
	const timers: Array<{ ms: number; fn: () => void; cancelled: boolean }> = [];
	const handOff = createHandOff({
		view: () => v,
		apply: (m) => applied.push(m.type),
		held: (m) => held.push(m.type),
		newStep: () => newSteps.push(applied.length),
		after: (ms, fn) => {
			const timer = { ms, fn, cancelled: false };
			timers.push(timer);
			return () => (timer.cancelled = true);
		},
	});
	const live = () => timers.filter((t) => !t.cancelled);
	return { handOff, applied, held, newSteps, timers, live };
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
			expect(takes(msg(type), { rowKind: 'post_scene_action' }), type).toBe(true);
			expect(takes(msg(type), { rowKind: 'scene_setting' }), type).toBe(false);
		}
	});

	it('a conscripted main character takes the chooser’s form, any other new asset does not', () => {
		const choosing = { rowKind: 'await_main_character_choice' };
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
		expect(h.held).toEqual([EventTypes.PlanResolved]);
	});

	it('a new phase releases it too: the last turn of the last row sends no row state', () => {
		const h = harness(view({ rowKind: 'post_scene_action' }));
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
		const h = harness(view({ rowKind: 'await_main_character_choice' }));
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
