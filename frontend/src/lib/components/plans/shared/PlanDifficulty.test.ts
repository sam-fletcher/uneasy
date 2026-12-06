import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import PlanDifficulty from './PlanDifficulty.svelte';
import { pieceIn } from '../pieceTestKit';
import { copyContext } from '#lib/plans/copyContext.js';

// The piece every plan draws before its dice land. What the number is lives in
// lib/plans/difficulty.test.ts; this pins that the wrapper hands it the table's state
// and draws it for a viewer who is not the preparer (it is the same for everyone).

const ctx = (over: Record<string, unknown> = {}) =>
	({
		plans: [],
		assets: [],
		activeRoll: null,
		players: [
			{ id: 1, display_name: 'ada', seat_order: 1, token_color: null },
			{ id: 2, display_name: 'bea', seat_order: 2, token_color: null },
		],
		rankings: [{ id: 1, game_id: 1, category: 'knowledge', player_id: 1, rank: 3 }],
		currentPlayerID: 2,
		...over,
	}) as never;

const plan = (over: Record<string, unknown> = {}) =>
	({
		id: 10,
		plan_type: 'seek_answers',
		status: 'resolving',
		preparer_id: 1,
		resolution_data: null,
		...over,
	}) as never;

const html = (props: Record<string, unknown>) => render(PlanDifficulty, { props: props as never }).body;
const text = (h: string) =>
	h
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/<[^>]+>/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();

describe('PlanDifficulty', () => {
	it("draws the piece for a viewer who is not the preparer: the preparer's rank, the number", () => {
		expect(pieceIn(html({ plan: plan(), ctx: ctx() }))).toMatchObject({
			value: 3,
			base: 3,
			from: 'easy',
			track: 'knowledge',
			rank: 3,
			rankPlayer: 1,
			pushes: [],
		});
	});

	it('labels its two lines, and writes no arithmetic, no "status" and no "lower is better"', () => {
		const t = text(html({ plan: plan(), ctx: ctx() }));
		expect(t).toContain('Rank');
		expect(t).toContain('Difficulty');
		expect(t).not.toMatch(/status|6 minus|lower rank|easy|hard/i);
	});

	it("draws the chip in the PREPARER's colour whoever looks: the same markup for each seat", () => {
		const colour = (seat: number) =>
			/--rank-chip-color: (#[0-9A-Fa-f]{6})/.exec(html({ plan: plan(), ctx: ctx({ currentPlayerID: seat }) }))?.[1];
		expect(colour(1)).toBeDefined();
		expect(colour(2)).toBe(colour(1));
	});

	// A demand by ada on bea's Seek Answers: bea (knowledge 2) outranks ada (power 4 against 1).
	const demand = () => ({
		plan: plan({ id: 21, plan_type: 'make_demands', preparer_id: 1, targeted_plan_id: 20 }),
		ctx: ctx({
			plans: [plan({ id: 20, preparer_id: 2 })],
			rankings: [
				{ id: 1, game_id: 1, category: 'knowledge', player_id: 2, rank: 2 },
				{ id: 2, game_id: 1, category: 'power', player_id: 2, rank: 1 },
				{ id: 3, game_id: 1, category: 'power', player_id: 1, rank: 4 },
			],
		}),
	});
	// One Make Demands state, several screens (round 16: a screen is its player's own, or a 1:1 copy of
	// the first waiting player's, in that player's words, "you" included).
	const screen = (over: Record<string, unknown>) => {
		const { plan: p, ctx: c } = demand();
		return text(html({ plan: p, ctx: { ...(c as object), ...over } }));
	};

	it('says "outranks you" on the demander\'s own screen', () => {
		expect(screen({ currentPlayerID: 1 })).toContain('+3: bea outranks you');
	});

	it("says it on a watcher's copy of the demander's screen too: the copy is the demander's, in their words", () => {
		const copy = copyContext(ctx({ ...(demand().ctx as object), currentPlayerID: 3 }) as never, 1);
		expect(copy.currentPlayerID).toBe(1);
		expect(copy.viewerID).toBe(3);
		expect(text(html({ plan: demand().plan, ctx: copy }))).toContain('+3: bea outranks you');
	});

	it("names both players on an aider's own screen, where neither name is theirs", () => {
		const t = screen({ currentPlayerID: 3 });
		expect(t).toContain('+3: bea outranks ada');
		expect(t).not.toMatch(/outranks you/);
	});

	it("names both on the outranker's own screen too", () => {
		expect(screen({ currentPlayerID: 2 })).toContain('+3: bea outranks ada');
	});

	it('says "you" nowhere else: a plan with no gap reads the same to everyone', () => {
		const t = text(html({ plan: plan(), ctx: ctx({ currentPlayerID: 1 }) }));
		expect(t).not.toMatch(/\byou(r)?\b/i);
	});

	it('counts the artifacts being invoked for Chronicle Histories, as a bracket past the rank', () => {
		const p = plan({ plan_type: 'chronicle_histories' });
		expect(pieceIn(html({ plan: p, ctx: ctx(), invokedCount: 5 }))).toMatchObject({
			value: 5,
			base: 3,
			pushes: ['artifacts:2'],
		});
	});

	it('draws nothing for a plan that never rolls', () => {
		expect(pieceIn(html({ plan: plan({ plan_type: 'make_war' }), ctx: ctx() }))).toBeNull();
		expect(text(html({ plan: plan({ plan_type: 'make_war' }), ctx: ctx() }))).toBe('');
	});

	it('draws nothing while the ranking it reads is not on this client', () => {
		expect(text(html({ plan: plan(), ctx: ctx({ rankings: [] }) }))).toBe('');
	});

	it("shows the roll's own difficulty once the plan has rolled", () => {
		const roll = { id: 4, plan_id: 10, difficulty: 5, adjusted_difficulty: null };
		expect(pieceIn(html({ plan: plan(), ctx: ctx({ activeRoll: roll }) }))?.value).toBe(5);
	});

	it("writes the bracket's words with the signed change first, naming the player in colour", () => {
		const roll = { id: 4, plan_id: 10, difficulty: 3, adjusted_difficulty: 5 };
		const body = html({ plan: plan(), ctx: ctx({ activeRoll: roll }) });
		expect(text(body)).toContain('+2 from the vote');
	});
});

// One orange bracket at most (round 20, rows 11-12). Where there is nothing for it to span it is a
// short tick at the final number, and the words still list every change.
describe('PlanDifficulty: the bracket, the tick and the ring', () => {
	const bea = (over: Record<string, unknown> = {}) => plan({ id: 20, preparer_id: 2, ...over });
	const ranksFor = (adaPower: number) => [
		{ id: 1, game_id: 1, category: 'knowledge', player_id: 2, rank: 2 },
		{ id: 2, game_id: 1, category: 'power', player_id: 2, rank: 1 },
		{ id: 3, game_id: 1, category: 'power', player_id: 1, rank: adaPower },
	];
	const demandOn = (target: unknown, rankings: unknown[], activeRoll: unknown = null) => ({
		plan: plan({ id: 21, plan_type: 'make_demands', preparer_id: 1, targeted_plan_id: 20 }),
		ctx: ctx({ plans: [target], rankings, activeRoll }),
	});

	it('draws one bracket, from the stop to the final number, and rings the stop', () => {
		const { plan: p, ctx: c } = demandOn(bea(), ranksFor(4));
		expect(pieceIn(html({ plan: p, ctx: c }))).toMatchObject({
			value: 5,
			base: 2,
			ring: 2,
			mark: 'bracket',
			pushes: ['gap:3'],
		});
	});

	it('lists two causes in ONE bracket, in order, not one bracket each', () => {
		const roll = { id: 5, plan_id: 21, difficulty: 3, adjusted_difficulty: 5 };
		const { plan: p, ctx: c } = demandOn(bea(), ranksFor(2), roll);
		const body = html({ plan: p, ctx: c });
		expect(pieceIn(body)).toMatchObject({ value: 5, base: 2, mark: 'bracket', pushes: ['gap:1', 'vote:2'] });
		expect((body.match(/class="bracket/g) ?? []).length).toBe(1);
		expect(text(body).replace(/\s+,/g, ',')).toContain('+1: bea outranks ada, +2 from the vote');
	});

	it('changes that cancel: the stop is ringed AND the final number, a tick stands for the bracket, the words list both', () => {
		// bea outranks ada by 1 (+1), then the vote takes it back (-1): the difficulty ends where the rank stopped.
		const roll = { id: 5, plan_id: 21, difficulty: 3, adjusted_difficulty: 2 };
		const { plan: p, ctx: c } = demandOn(bea(), ranksFor(2), roll);
		const body = html({ plan: p, ctx: { ...(c as object), currentPlayerID: 1 } });
		expect(pieceIn(body)).toMatchObject({ value: 2, base: 2, ring: 2, mark: 'tick', pushes: ['gap:1', 'vote:-1'] });
		expect(body).toContain('class="vtick');
		expect(body).not.toContain('class="bracket');
		expect(text(body)).toContain('+1: bea outranks you, \u22121 from the vote');
	});

	it('a demand on a Clandestinely Liaise with a power gap: the final number takes a tick alone, no ring, no bracket', () => {
		const { plan: p, ctx: c } = demandOn(bea({ plan_type: 'clandestinely_liaise' }), ranksFor(3));
		const body = html({ plan: p, ctx: { ...(c as object), currentPlayerID: 1 } });
		const piece = pieceIn(body);
		expect(piece).toMatchObject({ value: 2, mark: 'tick', pushes: ['gap:2'] });
		expect(piece?.ring, 'no ring where there is no stop').toBeUndefined();
		expect(piece?.from, 'no RANK line').toBeUndefined();
		expect(body).not.toContain('class="bracket');
		expect(text(body)).toContain('+2: bea outranks you');
	});

	it('a demand on a Clandestinely Liaise with no gap: a plain 1, nothing drawn under it', () => {
		const { plan: p, ctx: c } = demandOn(bea({ plan_type: 'clandestinely_liaise' }), [
			{ id: 2, game_id: 1, category: 'power', player_id: 2, rank: 4 },
			{ id: 3, game_id: 1, category: 'power', player_id: 1, rank: 1 },
		]);
		const body = html({ plan: p, ctx: c });
		expect(pieceIn(body)).toMatchObject({ value: 1, pushes: [] });
		expect(pieceIn(body)?.mark).toBeUndefined();
		expect(body).not.toContain('class="vtick');
		expect(body).not.toContain('class="bracket');
	});
});
