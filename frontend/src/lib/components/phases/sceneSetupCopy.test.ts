import { afterAll, describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';
import MainEventView from './MainEventView.svelte';
import type { Asset, Game, Player, RowState, SceneSetupDraft } from '#lib/api/index.js';
import { text as words } from '#lib/testing/html.js';

// Round 16: every player sees one screen. While the focus player sets a scene, everyone else sees a
// copy of the focus player's form, drawn AS the focus player (MainEventView hands the form the focus
// player as `currentPlayerID`, whoever is looking) and drawn from their broadcast draft. Set the copy
// beside the focus player's own screen and the only differences are what the switch (`data-watching`)
// and the guard (copyGuard) add, neither of which the server markup carries, plus the look of a pick
// someone else made (`theirs` against `selected`). Typing, pressing and the draft a watcher must
// never emit are the browser's (tests/e2e/scene_setup_copy.spec.ts).

// Set while the describes are collected (they render), not in a beforeAll.
vi.stubGlobal('window', { addEventListener: () => {}, removeEventListener: () => {} });
afterAll(() => vi.unstubAllGlobals());

const ALICE = 1; // the focus player
const BOB = 2;
const CAROL = 3;
const player = (id: number, name: string) =>
	({ id, display_name: name, seat_order: id, token_color: null }) as unknown as Player;
const players = [player(ALICE, 'alice'), player(BOB, 'bob'), player(CAROL, 'carol')];
const game = {
	id: 1,
	phase: 'main_event',
	current_row: 5,
	focus_player_id: ALICE,
	ending_mode: null,
	facilitator_id: ALICE,
} as Game;

const asset = (id: number, name: string, asset_type: string, owner_id: number, notes: number, extra: object = {}) =>
	({
		id,
		name,
		asset_type,
		owner_id,
		is_main_character: false,
		is_destroyed: false,
		is_leveraged: false,
		secret_count: 0,
		marginalia: Array.from({ length: notes }, (_, i) => ({ id: id * 10 + i, text: 'a note', is_torn: false })),
		...extra,
	}) as unknown as Asset;
// Alice's and bob's cards are each at risk (one note) and carol's are not: whose red is drawn says whose
// screen the cards are on.
const assets = [
	asset(1, 'Alice Hall', 'holding', ALICE, 1),
	asset(2, 'Bob Mill', 'holding', BOB, 1),
	asset(3, 'Carol Keep', 'holding', CAROL, 3),
	asset(4, 'Mara', 'peer', ALICE, 1, { is_main_character: true }),
	asset(5, 'Tibor', 'peer', BOB, 3),
	asset(6, 'Hale', 'peer', ALICE, 1),
];

const rowState: RowState = { kind: 'scene_setting', acting_player_ids: [ALICE] };
const draft = (over: Partial<SceneSetupDraft> = {}): SceneSetupDraft => ({
	player_id: ALICE,
	holding_id: null,
	custom_location: '',
	time_elapsed: '',
	time_note: '',
	present_peer_ids: [],
	idea: [],
	idea_asset: '',
	idea_asset_id: 0,
	idea_player_id: 0,
	idea_reroll: false,
	situation: '',
	...over,
});

function draw(viewer: number, sceneSetupDraft: SceneSetupDraft | null = null): string {
	return render(MainEventView, {
		props: {
			game,
			players,
			rankings: [],
			assets,
			currentPlayerID: viewer,
			recordRows: [],
			rowState,
			activeRoll: null,
			activeRollDice: [],
			activeRollVotes: [],
			activeRollParticipants: [],
			bankedDice: [],
			plans: [],
			planTokens: [],
			onPlansChanged: () => {},
			onRollCast: () => {},
			waitingOn: { waitees: [] },
			sceneSetupDraft,
		},
	}).body;
}

/** The form and the switch around it. */
function form(html: string): { on: string | undefined; markup: string } {
	const at = html.indexOf('<section class="scene-setup');
	// The box the form arrives in (lib/motion/stepRise.ts) stands between the switch and the form.
	const on = html
		.slice(0, at)
		.replace(/<!--[\s\S]*?-->/g, '')
		.match(/<div data-watching="(true|false)">\s*<div class="step-arrives">\s*$/)?.[1];
	return {
		on,
		markup: html.slice(at, html.indexOf('</section>', html.indexOf('Begin Scene', at)) + '</section>'.length),
	};
}

/** What a copy may differ in, taken out of both sides: native disabled and the markers copyGuard sets,
 *  the ids Svelte numbers per render, comments, and the look of a pick (the focus player's own is gold
 *  `selected`, someone else's grey `theirs`; `aria-pressed` and `aria-checked` still say which are picked). */
function normalise(html: string): string {
	return (
		html
			.replace(/<!--[\s\S]*?-->/g, '')
			// The scene idea: the focus player fetches theirs and a copy draws it from the draft, so
			// a server render (which runs no fetch) shows them differently. SceneSetupForm.test.ts
			// pins the copy's idea from a draft.
			.replace(/<div class="group idea-group[\s\S]*?(?=<div class="group )/, '')
			.replace(/ disabled(="[^"]*")?/g, '')
			.replace(/ aria-disabled="[^"]*"/g, '')
			.replace(/ tabindex="-?\d+"/g, '')
			.replace(/ data-copy-inert/g, '')
			.replace(/\b(id|for|aria-describedby|aria-labelledby)="[^"]*"/g, '$1=""')
			.replace(/\b(theirs|selected)\b ?/g, '')
			.replace(/class="([^"]*?) *"/g, 'class="$1"')
			.replace(/\s+/g, ' ')
			.trim()
	);
}
const marks = (html: string) => (html.match(/\bat-risk\b/g) ?? []).length;

describe("a watcher's copy of scene setup is the focus player's own screen", () => {
	const own = form(draw(ALICE));

	it('is greyed by the switch for a watcher, and live for the focus player', () => {
		expect(own.on).toBe('false');
		expect(form(draw(BOB)).on).toBe('true');
		expect(form(draw(CAROL)).on).toBe('true');
	});

	it.each([
		['bob', BOB],
		['carol', CAROL],
	])('draws the same markup for %s as for the focus player', (_n, viewer) => {
		expect(normalise(form(draw(viewer)).markup)).toBe(normalise(own.markup));
	});

	it('draws a real form, so the comparison covers something', () => {
		const t = words(own.markup);
		for (const w of [
			'Where',
			'When',
			'Who else is here',
			'The situation',
			'Alice Hall',
			'Always present',
			'Begin Scene',
		])
			expect(t).toContain(w);
	});

	it("draws the red on the focus player's at-risk cards for every viewer, and on nobody else's", () => {
		const seen = (viewer: number) => form(draw(viewer)).markup;
		expect(marks(seen(ALICE))).toBeGreaterThan(0);
		// Bob's own Bob Mill is at risk too: it must not draw red on bob's copy, which is alice's screen.
		expect(marks(seen(BOB))).toBe(marks(seen(ALICE)));
		const bobsCard = seen(BOB).match(/<div class="card[^"]*"[^>]*>(?:(?!<div class="card)[\s\S])*?Bob Mill/)?.[0] ?? '';
		expect(bobsCard).not.toMatch(/\bat-risk\b/);
	});

	it('shows the draft the focus player has broadcast, and the draft only', () => {
		const copy = form(draw(BOB, draft({ holding_id: 1, time_elapsed: 'days', present_peer_ids: [6] }))).markup;
		expect(copy).toMatch(/aria-pressed="true"[^>]*>(?:<!---->)?Days later</);
		// A card's box is named by the card.
		const checked = (name: string) =>
			copy
				.match(new RegExp(`<span[^>]*role="checkbox"[^>]*aria-label="${name}"[^>]*>`))?.[0]
				.match(/aria-checked="(true|false)"/)?.[1];
		expect(checked('Alice Hall')).toBe('true');
		expect(checked('Bob Mill')).toBe('false');
		expect(checked('Hale')).toBe('true');
	});

	it("names no one in the first person but the focus player's own words, and has no native disabled control but the always-present card", () => {
		const copy = form(draw(CAROL)).markup;
		expect(words(copy)).not.toMatch(/\balice['’]s\b/);
		expect(copy.match(/<(button|input)\b[^>]*\bdisabled\b/g) ?? []).toEqual(
			// The button, greyed by the empty form on the focus player's own screen too.
			form(draw(ALICE)).markup.match(/<(button|input)\b[^>]*\bdisabled\b/g) ?? [],
		);
	});
});
