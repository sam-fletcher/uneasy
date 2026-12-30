import { afterAll, describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';
import ShakeUpView from './ShakeUpView.svelte';
import type { Asset, Game, Player, Ranking, ShakeUpSnapshot, ShakeUpSpend } from '#lib/api/index.js';
import { text as words } from '#lib/testing/html.js';

// The spender's pay screen for a claimed title (owner, 2026-12-15): a peer with all four marginalia
// full takes the title onto one the spender picks and rewrites, asked beside Commit or Pay when
// the cost is settled. A server render runs no effects, so what is pinned is the markup for each
// viewer and each board; what typing and pressing do belongs to the browser (tests/e2e/shake_up_title.spec.ts)
// and the rules for the pick to lib/shakeUp/shakeUpTitle.test.ts.

vi.stubGlobal('window', { addEventListener: () => {}, removeEventListener: () => {} });
afterAll(() => vi.unstubAllGlobals());

const ALICE = 1;
const BOB = 2;
const player = (id: number, name: string) =>
	({
		id,
		game_id: 1,
		display_name: name,
		seat_order: id,
		token_color: null,
		is_facilitator: id === 1,
	}) as unknown as Player;
const PLAYERS = [player(ALICE, 'alice'), player(BOB, 'bob')];
const RANKINGS = PLAYERS.map((p, i) => ({
	id: i + 1,
	game_id: 1,
	player_id: p.id,
	category: 'power',
	rank: i + 1,
})) as Ranking[];
const GAME = {
	id: 1,
	phase: 'shake_up',
	shake_up_category: 'power',
	shake_up_step: 2,
	throne_established: false,
} as unknown as Game;

type NoteSpec = { text: string; is_torn?: boolean; title?: string | null };
const peer = (id: number, notes: NoteSpec[]): Asset =>
	({
		id,
		name: 'Hale',
		owner_id: ALICE,
		asset_type: 'peer',
		is_destroyed: false,
		is_main_character: false,
		is_leveraged: false,
		secret_count: 0,
		marginalia: notes.map((n, i) => ({ id: id * 10 + i, position: i + 1, is_torn: false, title: null, ...n })),
	}) as unknown as Asset;

const FULL: NoteSpec[] = [
	{ text: 'owes the guild' },
	{ text: 'a scar', is_torn: true },
	{ text: 'loyal' },
	{ text: 'proud' },
];
const SPEND = {
	id: 50,
	game_id: 1,
	player_id: ALICE,
	category: 'power',
	option_key: 'claim_title',
	target_asset_id: 13,
	target_title_id: 'spymaster',
	title_flavor: null,
	base_cost: 1,
	final_cost: null,
	committed_at: null,
	abandoned_at: null,
	applied: false,
} as unknown as ShakeUpSpend;

/** The settled cost: nobody left to react, `extra` over the base. */
function settled(extra: number): ShakeUpSnapshot {
	return {
		phase: 'shake_up',
		shake_up_category: 'power',
		shake_up_step: 2,
		tokens: [
			{ id: ALICE, shake_up_tokens: 4, act_tokens: 5 },
			{ id: BOB, shake_up_tokens: 0, act_tokens: 0 },
		],
		options: [],
		open_spend: {
			spend: SPEND,
			title_name: 'The Spymaster',
			round: 1,
			round_open: false,
			extra,
			cant_afford: 5,
			rounds: [],
			picked_ids: [],
			my_pick: null,
			pending_reactor_ids: [],
			commit_ready: true,
		},
	};
}

function draw(snapshot: ShakeUpSnapshot, viewer: number, notes: NoteSpec[]): string {
	return render(ShakeUpView, {
		props: {
			gameID: '1',
			game: GAME,
			players: PLAYERS,
			assets: [peer(13, notes)],
			rankings: RANKINGS,
			currentPlayerID: viewer,
			snapshot,
			activeRoll: null,
			activeRollDice: [],
			activeRollParticipants: [],
			waitingOn: { waitees: [] },
		},
	}).body;
}

/** The button whose label is `label`, as its opening tag. */
const button = (html: string, label: string): string => {
	const m = html.match(new RegExp(`<button[^>]*>\\s*(?:<!---->)?\\s*${label}\\s*(?:<!---->)?\\s*</button>`));
	if (!m) throw new Error(`no "${label}" button in ${words(html)}`);
	return m[0];
};
const isDisabled = (html: string, label: string) => /\sdisabled(=|\s|>)/.test(button(html, label));

describe('a claimed title on a peer whose four slots are full', () => {
	const html = draw(settled(0), ALICE, FULL);

	it('asks which marginalia carries it, beside Commit', () => {
		expect(words(html)).toContain('Marginalia to carry The Spymaster');
	});

	it('offers the intact ones with no title, and not the torn one', () => {
		const tiles = html.match(/<button[^>]*class="[^"]*su-note[^"]*"[^>]*>[\s\S]*?<\/button>/g) ?? [];
		expect(tiles.map((t) => words(t))).toEqual(['owes the guild', 'loyal', 'proud']);
		expect(tiles.every((t) => t.includes('aria-pressed="false"'))).toBe(true);
	});

	it('waits on the pick: Commit is not pressable until one is chosen and worded', () => {
		expect(isDisabled(html, 'Commit')).toBe(true);
		expect(html).not.toContain('title-note-input'); // nothing to word yet
	});

	it('says "marginalia", never "note"', () => {
		expect(words(html).toLowerCase()).not.toMatch(/\bnotes?\b/);
	});
});

describe('the same claim with a free slot', () => {
	it('asks nothing: the title takes a new marginalia, and Commit is ready', () => {
		const html = draw(settled(0), ALICE, FULL.slice(0, 3));
		expect(words(html)).not.toContain('Marginalia to carry');
		expect(isDisabled(html, 'Commit')).toBe(false);
	});
});

describe('a raised cost', () => {
	const html = draw(settled(1), ALICE, FULL);

	it('holds Pay for the pick but never holds Abandon', () => {
		expect(isDisabled(html, 'Pay 1 more')).toBe(true);
		expect(isDisabled(html, 'Abandon')).toBe(false);
	});
});

describe('a full peer none of whose marginalia can carry a title', () => {
	it('says so, and holds Commit (the announce would not have let it in)', () => {
		const html = draw(settled(0), ALICE, [
			{ text: 'a', is_torn: true },
			{ text: 'b', title: 'monarch' },
			{ text: 'c', is_torn: true },
			{ text: 'd', title: 'true_heir' },
		]);
		expect(words(html)).toContain("None of Hale's marginalia can carry a title now");
		expect(isDisabled(html, 'Commit')).toBe(true);
	});
});

describe("a watcher's copy", () => {
	const html = draw(settled(0), BOB, FULL);

	it('draws the picker on the spender’s screen, greyed, with nothing picked and no field', () => {
		const copy = html.slice(html.indexOf('<div data-watching='));
		expect(copy).toMatch(/<div data-watching="true">/);
		expect(words(copy)).toContain('Marginalia to carry The Spymaster');
		expect(copy).not.toContain('aria-pressed="true"');
		expect(copy).not.toContain('title-note-input');
		expect(isDisabled(html, 'Commit')).toBe(true);
	});
});
