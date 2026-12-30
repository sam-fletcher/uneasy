import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';
import type { Game, Plan, Player, RowState, RowStateKind, Scene } from '#lib/api/index.js';
import { SAVED_OWNER_KEY, savedKey, writeSaved } from '#lib/savedText.svelte.js';
import MainEventView from './MainEventView.svelte';

/*
 * The open step's heading replaced the page-level Waiting On bar, which was
 * always drawn. MainEventView draws the heading BY DEFAULT and lets a card, the
 * preparation step or an open roll claim it, so no state can be left without
 * one. Rendering on the server runs no effects, so no one has claimed it: what
 * shows is the default, which is exactly the state a headingless screen would be
 * in. Each row state here is one the old bar covered that has no card of its own
 * (or no card yet).
 */

// useWindowEvents removes its listeners on teardown, and a server render has no window.
beforeAll(() => vi.stubGlobal('window', { addEventListener: () => {}, removeEventListener: () => {} }));
afterAll(() => vi.unstubAllGlobals());

const players = [
	{ id: 1, display_name: 'alice' },
	{ id: 2, display_name: 'bob' },
] as Player[];

const game = {
	id: 1,
	phase: 'main_event',
	current_row: 5,
	focus_player_id: 1,
	ending_mode: null,
	facilitator_id: 1,
} as Game;

function view(
	rowState: RowState | null,
	currentPlayerID: number | null = 2,
	plans: Plan[] = [],
	activeScene: Scene | null = null,
	gameNow: Game = game,
	context?: Map<symbol, unknown>,
): string {
	const { body } = render(MainEventView, {
		context,
		props: {
			game: gameNow,
			players,
			rankings: [],
			assets: [],
			currentPlayerID,
			recordRows: [],
			rowState,
			activeRoll: null,
			activeRollDice: [],
			activeRollVotes: [],
			activeRollParticipants: [],
			bankedDice: [],
			plans,
			activeScene,
			planTokens: [],
			onPlansChanged: () => {},
			onRollCast: () => {},
			waitingOn: { waitees: [] },
		},
	});
	return body.replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ' ');
}
// The heading as it reads: tags stripped, "Waiting on alice. The next step".
const headings = (html: string) =>
	[...html.matchAll(/<h2 class="step-heading[^"]*"[^>]*>(.*?)<\/h2>/g)].map((m) =>
		m[1]
			.replace(/<[^>]*>/g, '')
			.replace(/\s+/g, ' ')
			.replace(/ ([.,])/g, '$1')
			.trim(),
	);
const state = (kind: RowStateKind, acting = [1]): RowState => ({ kind, acting_player_ids: acting });

describe('the open step always has a heading', () => {
	// None of these has a plan card on screen: a plan pending before it kicks off,
	// a scene before the scene has loaded (so no scene panel yet), a war's cost with
	// no war plan to show, and a plan whose panel has not loaded (no plans fetched).
	const cases: Array<[string, RowState, string]> = [
		['a plan pending before kick-off', state('plan_pending'), 'Waiting on alice. The next step'],
		['a plan resolving whose panel has not loaded', state('plan_resolving'), 'Waiting on alice. The next step'],
		['an active scene before the scene has loaded', state('scene_active'), 'Waiting on alice. The scene'],
		['a cost of battle with no war on screen', state('await_battle_cost'), 'Waiting on alice. Pay the cost of battle'],
		[
			'a surrender claim with no war on screen',
			state('await_surrender_claim'),
			'Waiting on alice. Take the spoils of war',
		],
		['an open roll before it has loaded', state('await_dice_roll'), 'Waiting on alice. The roll'],
		[
			'Make War resolving, which draws its own panel',
			{ ...state('plan_resolving'), plan_id: 9 },
			'Waiting on alice. The next step',
		],
	];
	it.each(cases)('%s', (_name, rowState, text) => {
		expect(headings(view(rowState))).toEqual([text]);
	});

	// MakeWarPanel draws its own header and never uses the plan's card, so a resolving
	// Make War is the case a "the card draws the heading" design would leave bare.
	it('a resolving Make War plan, whose panel draws no card, is headed too', () => {
		const war = { id: 9, plan_type: 'make_war', status: 'resolving', preparer_id: 1, row_number: 5 } as Plan;
		expect(headings(view({ ...state('plan_resolving'), plan_id: 9 }, 2, [war]))).toEqual([
			'Waiting on alice. The next step',
		]);
	});

	it("is the viewer's own when it is their move", () => {
		expect(headings(view(state('plan_pending', [2])))).toEqual(['Your move. The next step']);
	});

	// A turn's scene from the row before can still be on the page when the row state lands.
	it('a delayed newcomer is the step, above any scene, live for their player and a copy for the rest', () => {
		const rowState: RowState = {
			...state('await_late_arrival'),
			late_arrival: { id: 3, name: 'Sir Oswin', player_id: 1, origin_plan_id: 4 },
		};
		const scene = { id: 8, kind: 'turn', focus_player_id: 1, situation: 'A quiet moment.' } as unknown as Scene;
		const own = view(rowState, 1, [], scene);
		const watching = view(rowState, 2, [], scene);
		expect(headings(own)).toEqual(['Your move. Describe Sir Oswin']);
		expect(headings(watching)).toEqual(['Waiting on alice. Describe Sir Oswin']);
		for (const html of [own, watching]) {
			expect(html).toContain('First marginalia');
			expect(html, 'an asset’s name in a heading is italic').toMatch(/Describe <em[^>]*>Sir Oswin<\/em>/);
		}
		expect(own).not.toContain('data-watching="true"');
		expect(watching).toContain('data-watching="true"');
	});

	it('a delayed newcomer’s step says who introduced them and where they were delayed, above the heading, for everyone', () => {
		const rowState: RowState = {
			...state('await_late_arrival'),
			late_arrival: { id: 3, name: 'Sir Oswin', player_id: 1, origin_plan_id: 4 },
		};
		const origin = {
			id: 4,
			plan_type: 'make_introductions',
			status: 'resolved',
			preparer_id: 1,
			row_number: 2,
		} as Plan;
		for (const viewer of [1, 2]) {
			const text = view(rowState, viewer, [origin])
				.replace(/<style[\s\S]*?<\/style>|<!--[\s\S]*?-->|<[^>]+>/g, '')
				.replace(/\s+/g, ' ');
			expect(text).toMatch(
				/introduced Sir Oswin, delayed on row 2.*Describe Sir Oswin.*Sir Oswin reaches court at last\. Give them a marginalia\./,
			);
		}
	});

	it('draws exactly one, never two', () => {
		for (const [, rowState] of cases) expect(headings(view(rowState))).toHaveLength(1);
	});

	it('draws none when the game waits on no one (a beat the server ends itself)', () => {
		expect(headings(view({ kind: 'finale_row_complete' }))).toEqual([]);
		expect(headings(view(null))).toEqual([]);
	});
});

// The page can hold row 0 in the Main Event until its opening load lands (no `row.advanced` announces
// row 1), and the server is at row 1 or later from the first moment. The scene form's saved words and
// opening-scene wording must not change when the 1 arrives (lib/plans/turnDraft.ts, sceneFormRow). Its turn
// is pinned beside that function's tests.
describe('the scene form before row 1 has reached the page', () => {
	const form = (current_row: number, context?: Map<symbol, unknown>) =>
		view(state('scene_setting'), 1, [], null, { ...game, current_row }, context);

	it('is row 1’s form already, with no time chips', () => {
		expect(form(2)).toContain('Moments later');
		expect(form(1)).not.toContain('Moments later');
		expect(form(0)).not.toContain('Moments later');
	});

	it('files what is typed under row 1', () => {
		const stored = new Map<string, string>();
		vi.stubGlobal('window', {
			addEventListener: () => {},
			removeEventListener: () => {},
			localStorage: {
				getItem: (k: string) => stored.get(k) ?? null,
				setItem: (k: string, v: string) => stored.set(k, v),
			},
		});
		const alice = { gameID: 1, playerID: 1 };
		writeSaved(savedKey(alice, 'row:1:scene:location'), 'The Orangery');
		expect(form(0, new Map([[SAVED_OWNER_KEY, () => alice]]))).toContain('value="The Orangery"');
	});
});
