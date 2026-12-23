import { describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';
import LiaiseDelayReveal from './liaise/DelayReveal.svelte';
import WhenWillISeeYouAgain from './liaise/WhenWillISeeYouAgain.svelte';
import { clStateOf, liaiseSeats } from './liaise/shared';
import type { Plan } from '#lib/api/index.js';
import type { PlanContext } from './types';
import { copyContext } from '#lib/plans/copyContext.js';

// Round 16: Liaise's delay reveal and closing reveal, drawn as a copy of the first waiting seat. Rendered through
// the real panels with the ballot swapped for a probe that says what it is handed, so this pins the plumbing: the
// ballot is drawn as the seat the screen is drawn as, and the seats of the REAL VIEWER (who gets their own locked
// ballot beside it) come from the viewer, whoever the screen is drawn as.
vi.mock('./SimultaneousRevealInput.svelte', async () => ({
	default: (await import('../RevealInputProbe.svelte')).default,
}));

const A = 1,
	V = 2,
	C = 3; // A prepared the liaison, V is the partner, C is a bystander
const PLAYERS = [
	{ id: A, display_name: 'ravi' },
	{ id: V, display_name: 'sol' },
	{ id: C, display_name: 'mei' },
];
const plan = (phase: string, extra: object = {}) =>
	({
		id: 9,
		plan_type: 'clandestinely_liaise',
		status: 'pending',
		preparer_id: A,
		preparation_notes: 'x',
		resolution_data: JSON.stringify({
			liaise: { phase, partner_id: V, delay_reveal_id: 5, redelay_reveal_id: 6, ...extra },
		}),
	}) as unknown as Plan;
const ctxFor = (p: Plan, viewer: number): PlanContext =>
	({
		gameID: 1,
		currentRow: 5,
		endingMode: null,
		plans: [p],
		assets: [],
		players: PLAYERS as never,
		rankings: [],
		currentPlayerID: viewer,
		focusPlayerID: null,
		isFocusPlayer: false,
		rollActive: false,
		rollOutcome: null,
		activeRoll: null,
		onRollCreated: () => {},
		onPlansChanged: () => {},
		onPlanPrepared: () => {},
		readOnly: false,
		prepDraft: null,
		emitPrepDraft: () => {},
	}) as PlanContext;
const probe = (html: string) =>
	Object.fromEntries([...html.matchAll(/<p>(\w+)=([^<]*)<\/p>/g)].map((m) => [m[1], m[2]])) as Record<string, string>;

describe('the delay reveal, drawn as the first waiting seat', () => {
	const p = plan('delay_reveal');
	const draw = (c: PlanContext) => probe(render(LiaiseDelayReveal, { props: { ctx: c, plan: p } }).body);

	it("a bystander's copy is the first seat's ballot, and the bystander has no seat of their own", () => {
		expect(draw(copyContext(ctxFor(p, C), A))).toMatchObject({
			drawnAs: String(A),
			viewerSeats: '[]',
			actingAs: 'none',
		});
	});

	it("a finished partner's copy of the preparer's ballot carries the partner's own seat", () => {
		expect(draw(copyContext(ctxFor(p, V), A))).toMatchObject({
			drawnAs: String(A),
			viewerSeats: `[${V}]`,
			actingAs: 'none',
		});
	});

	it("a finished preparer's copy of the partner's ballot carries the preparer's own seat", () => {
		expect(draw(copyContext(ctxFor(p, A), V))).toMatchObject({
			drawnAs: String(V),
			viewerSeats: `[${A}]`,
			actingAs: 'none',
		});
	});

	it("a waitee's own screen is live: no viewer seats at all", () => {
		expect(draw(ctxFor(p, A))).toMatchObject({ drawnAs: String(A), viewerSeats: 'none', actingAs: 'none' });
	});

	it("the viewer's seats are not the seats of the player it is drawn as", () => {
		const asA = liaiseSeats(ctxFor(p, A), p, clStateOf(p)).mySeats;
		expect(asA).toEqual([A]);
		expect(draw(copyContext(ctxFor(p, V), A)).viewerSeats).not.toBe(JSON.stringify(asA));
	});
});

describe('"When will I see you again", drawn as the first waiting seat', () => {
	const p = plan('when_will_i_see_you_again');
	const draw = (c: PlanContext) => {
		const seats = liaiseSeats(c, p, clStateOf(p));
		return probe(render(WhenWillISeeYouAgain, { props: { ctx: c, plan: p, seats } }).body);
	};

	it("carries the viewer's own seat beside a copy of the other seat's ballot", () => {
		expect(draw(copyContext(ctxFor(p, V), A))).toMatchObject({ drawnAs: String(A), viewerSeats: `[${V}]` });
		expect(draw(copyContext(ctxFor(p, C), A))).toMatchObject({ drawnAs: String(A), viewerSeats: '[]' });
	});

	it('asks for the rows until the next meeting', () => {
		expect(draw(ctxFor(p, A)).prompt).toBe('Rows until the next meeting');
	});

	it('a live screen carries none', () => {
		expect(draw(ctxFor(p, A)).viewerSeats).toBe('none');
	});
});
