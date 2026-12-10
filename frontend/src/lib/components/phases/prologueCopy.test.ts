import { afterAll, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render } from 'svelte/server';
import PrologueView from './PrologueView.svelte';
import { MARGINALIA_STEP_LABEL } from '#lib/prologue/ownMove.js';
import type {
	Asset,
	Game,
	Player,
	PlayerCardRow,
	PrologueClaim,
	PrologueRankingStep,
	PrologueSheet,
	Ranking,
} from '#lib/api/index.js';

// Round 16, "The Prologue gets the copy too": choosing a tile and ordering the unranked players each
// wait on ONE player. That player sees their own live screen; every other viewer sees a copy of it,
// drawn AS them (their pips, their "you" words), grey (`data-watching`) and inert (copyGuard), neither
// of which the server markup carries. So for each step: set the copy beside the actor's own screen
// and the only differences are what the switch and the guard add. A viewer's own optional move (the
// marginalia row) sits BELOW the copy, live, in a `data-watching='off'` wrapper. Declare and closing
// are not copy steps: a player who is done keeps their own screen.
//
// svelte/server runs no effects, so what is pinned is each step's words and structure per viewer
// (`snapshot` seeds the state the table would have fetched). Opening a sheet and pressing a button
// belong to the browser: the sheet panels are shut on a server render, so the tile rows and
// "Claim this tile" are looked at in the real app.

vi.stubGlobal('window', { addEventListener: () => {}, removeEventListener: () => {} });
afterAll(() => vi.unstubAllGlobals());

const ALICE = 1;
const BOB = 2;
const CAROL = 3;
const DAVE = 4;
const player = (id: number, name: string) =>
	({
		id,
		game_id: 1,
		account_id: id,
		display_name: name,
		seat_order: id,
		token_color: null,
		is_facilitator: id === 1,
	}) as unknown as Player;
const PLAYERS = [player(ALICE, 'alice'), player(BOB, 'bob'), player(CAROL, 'carol'), player(DAVE, 'dave')];

const note = (id: number) => ({ id, text: 'a note', is_torn: false });
const peer = (id: number, owner_id: number, name: string, notes: number): Asset =>
	({
		id,
		name,
		owner_id,
		asset_type: 'peer',
		is_destroyed: false,
		is_main_character: false,
		is_leveraged: false,
		secret_count: 0,
		marginalia: Array.from({ length: notes }, (_, i) => note(id * 10 + i)),
	}) as unknown as Asset;
// alice has two assets one note from the brink (and needing one); carol has one; bob and dave none.
// The row's count is the VIEWER's: alice's copy of bob's screen says 2, carol's says 1, and bob, who is up,
// has none of it.
const ASSETS = [
	peer(10, ALICE, 'Mara', 1),
	peer(11, ALICE, 'Hale', 0),
	peer(12, BOB, 'Tibor', 3),
	peer(13, CAROL, 'Ines', 1),
	peer(14, DAVE, 'Orsk', 4),
];

const SHEETS = [
	{
		type: 'titles',
		display_name: 'Titles',
		choice_asset_type: 'Artifact',
		choices: [
			{
				id: 'monarch',
				name: 'The Monarch',
				description: 'Sits the throne.',
				cards: [
					{ suit: 'S', value: 'K' },
					{ suit: 'D', value: '9' },
				],
			},
			{
				id: 'general',
				name: 'The General',
				description: 'Commands the army.',
				cards: [
					{ suit: 'S', value: '7' },
					{ suit: 'C', value: '4' },
				],
			},
		],
	},
	{
		type: 'hailing_from',
		display_name: 'Hailing From',
		choice_asset_type: 'Holding',
		choices: [
			{
				id: 'north',
				name: 'The North',
				description: 'Cold country.',
				cards: [
					{ suit: 'C', value: '2' },
					{ suit: 'D', value: '3' },
				],
			},
		],
	},
] as unknown as PrologueSheet[];

// alice has spent two of her three choices, bob one, so the pips say whose screen is drawn: bob's is
// "2 of 3 left", alice's "1 of 3 left", and a copy of bob's screen must say bob's on alice's phone.
const CLAIMS: PrologueClaim[] = [
	{ sheet_type: 'titles', tile_id: 'monarch', player_id: ALICE, turn_number: 1 },
	{ sheet_type: 'hailing_from', tile_id: 'north', player_id: ALICE, turn_number: 2 },
	{ sheet_type: 'titles', tile_id: 'general', player_id: BOB, turn_number: 3 },
];
const card = (id: number, player_id: number, suit: 'C' | 'D' | 'S' | 'H', value: string): PlayerCardRow => ({
	id,
	game_id: 1,
	player_id,
	card_suit: suit,
	card_value: value,
});
const CARDS = [
	card(1, ALICE, 'S', 'K'),
	card(2, ALICE, 'D', '9'),
	card(3, BOB, 'S', '7'),
	card(4, BOB, 'H', 'A'),
	card(5, DAVE, 'H', '5'),
];

const GAME = {
	id: 1,
	join_code: 'ABC123',
	created_at: '',
	facilitator_id: 1,
	phase: 'prologue',
	current_row: 0,
	focus_player_id: null,
	ending_mode: null,
	ending_vote_open: false,
	dummy_token_mode: 'static',
	prologue_ranking_step: null,
	shake_up_category: null,
	shake_up_step: null,
	throne_established: false,
} as unknown as Game;

const rk = (id: number, rank: number, player_id: number | null): Ranking =>
	({ id, game_id: 1, player_id, category: 'power', rank }) as Ranking;
// Four players: a dummy holds rank 3. dave tops power, alice is second, bob and carol put no cards on
// it, so dave orders them.
const RANKINGS = [rk(1, 1, DAVE), rk(2, 2, ALICE), rk(3, 3, null)];

type Seed = {
	step: PrologueRankingStep | null;
	/** The one player still to claim (the old one-at-a-time seed): shorthand for `claimants: [active]`. */
	active: number | null;
	/** Everyone with no claim yet in the open round, when there is more than one. Overrides `active`. */
	claimants?: number[];
	/** Players who tapped "Done" on the track. */
	done?: number[];
};
/** One viewer's Prologue, as the table draws it. `currentPlayerID: null` is a spectator. */
function draw(seed: Seed, viewer: number | null, assets: Asset[] = ASSETS): string {
	return render(PrologueView, {
		props: {
			gameID: '1',
			game: { ...GAME, prologue_ranking_step: seed.step },
			players: PLAYERS,
			assets,
			rankings: seed.step ? RANKINGS : [],
			currentPlayerID: viewer,
			waitingOn: { waitees: [] },
			snapshot: {
				sheets: SHEETS,
				claims: CLAIMS,
				cards: CARDS,
				claimantIDs: seed.claimants ?? (seed.active == null ? [] : [seed.active]),
				done: (seed.done ?? []).map((player_id) => ({ player_id, track: 'power' as const, done: true })),
			},
		},
	}).body;
}

const CHOOSING: Seed = { step: null, active: BOB };
const PLACE: Seed = { step: 'place_set_asides_power', active: null };

/** The copy's wrapper and everything inside it, up to the viewer's own move. */
const copyPart = (html: string) => html.split('<div data-watching="off"')[0];

/** What a copy may differ in, taken out of both sides: the switch itself, native `disabled` and the
 *  markers copyGuard sets, the ids Svelte numbers per render, and comments. */
function normalise(html: string): string {
	return html
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/<div data-watching="(true|false)">/g, '<div data-watching="x">')
		.replace(/ aria-disabled="[^"]*"/g, '')
		.replace(/ tabindex="-?\d+"/g, '')
		.replace(/ data-copy-inert/g, '')
		.replace(/\b(id|for|aria-describedby|aria-labelledby|aria-controls)="[^"]*"/g, '$1=""')
		.replace(/class="([^"]*?) *"/g, 'class="$1"')
		.replace(/\s+/g, ' ')
		.trim();
}
const words = (html: string) =>
	html
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/<[^>]+>/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
const switchOf = (html: string) => html.match(/<div data-watching="(true|false)">/)?.[1];
const OWN_MOVE = 'data-watching="off"';

describe('choosing a tile (the game waits on the player whose turn it is)', () => {
	const own = draw(CHOOSING, BOB);

	it.each([
		['alice, who has spent two choices', ALICE],
		['carol, who has spent none', CAROL],
		['dave', DAVE],
		['a spectator', null],
	])("draws %s the chooser's own screen, in a switch that greys it", (_n, viewer) => {
		const copy = draw(CHOOSING, viewer);
		expect(switchOf(copy)).toBe('true');
		expect(switchOf(own)).toBe('false');
		// Without the viewer's own move under it (assets are the viewer's own business, so the
		// comparison is drawn with none at risk), the whole screen is the chooser's.
		const bare = draw(CHOOSING, viewer, []);
		expect(normalise(bare)).toBe(normalise(draw(CHOOSING, BOB, [])));
	});

	it("draws the chooser's choices left, not the viewer's, so it is bob's screen on alice's phone", () => {
		// bob has claimed one of three; alice, two. The status pips are a role="img" naming the count.
		expect(draw(CHOOSING, ALICE)).toContain('2 of 3 choices left');
		expect(draw(CHOOSING, ALICE)).not.toContain('1 of 3 choices left');
		expect(draw(CHOOSING, BOB)).toContain('2 of 3 choices left');
		// alice acting herself would read her own.
		expect(draw({ step: null, active: ALICE }, ALICE)).toContain('1 of 3 choices left');
	});

	it("draws the chooser's 'Claim one tile from any category.' on the copy, as it does on their own screen", () => {
		for (const viewer of [BOB, ALICE, CAROL, null]) {
			expect(words(draw(CHOOSING, viewer))).toContain('Claim one tile from any category.');
			// The round is the title bar's and the count is shown nowhere, on a copy as on a live screen.
			expect(words(draw(CHOOSING, viewer))).not.toMatch(/tiles chosen|Round \d of/);
		}
	});

	it('keeps a viewer who is up on their own live screen, with nothing under it', () => {
		expect(switchOf(draw({ step: null, active: ALICE }, ALICE))).toBe('false');
		expect(draw({ step: null, active: ALICE }, ALICE)).not.toContain(OWN_MOVE);
	});

	it('draws the sheets as disclosures a watcher can still open (aria-expanded, which copyGuard lets through)', () => {
		const html = draw(CHOOSING, ALICE);
		expect(html.match(/aria-expanded="false"/g)?.length).toBeGreaterThanOrEqual(3);
	});
});

describe('choosing a tile in a round with several players still to claim', () => {
	// Round 1 and alice and bob both still owe a claim: they claim at once, first come first served.
	const TWO: Seed = { step: null, active: null, claimants: [ALICE, BOB] };

	it('gives each of them their own live screen, in the same round', () => {
		for (const viewer of [ALICE, BOB]) {
			const html = draw(TWO, viewer);
			expect(switchOf(html)).toBe('false');
			expect(words(html)).toContain('Claim one tile from any category.');
		}
		// Each reads their own choices left: alice has spent two, bob one.
		expect(draw(TWO, ALICE)).toContain('1 of 3 choices left');
		expect(draw(TWO, BOB)).toContain('2 of 3 choices left');
	});

	it("draws a viewer who has already claimed the first claimant's screen, as a copy", () => {
		// carol is not owed: she watches the first player in join order who is, which is alice.
		const copy = draw(TWO, CAROL, []);
		expect(switchOf(copy)).toBe('true');
		expect(normalise(copy)).toBe(normalise(draw(TWO, ALICE, [])));
		expect(draw(TWO, CAROL)).toContain('1 of 3 choices left');
	});

	it('follows the next claimant once the first has claimed', () => {
		const afterAlice: Seed = { step: null, active: null, claimants: [BOB] };
		expect(draw(afterAlice, ALICE)).toContain('2 of 3 choices left');
		expect(switchOf(draw(afterAlice, ALICE))).toBe('true');
		expect(switchOf(draw(afterAlice, BOB))).toBe('false');
	});
});

describe("the off-turn marginalia row: the viewer's own move, below the copy", () => {
	it('is under "While you wait", in a wrapper that puts the real colours back, after the whole copy', () => {
		const html = draw(CHOOSING, ALICE);
		expect(html).toContain(OWN_MOVE);
		const own = html.slice(html.indexOf(OWN_MOVE));
		expect(words(own)).toContain('While you wait');
		expect(words(own)).toContain(MARGINALIA_STEP_LABEL);
		expect(words(own)).toContain('2 of your assets need marginalia');
		// Nothing of the screen follows it, and none of it is inside the copy.
		expect(words(copyPart(html))).not.toContain('marginalia');
		expect(words(copyPart(html))).toContain('Titles');
		expect(html.indexOf('While you wait')).toBeGreaterThan(html.indexOf('Hailing From'));
		// The copy's switch closes before the viewer's own move opens.
		const before = html.slice(0, html.indexOf(OWN_MOVE));
		expect(before.match(/<div data-watching="true">/g)).toHaveLength(1);
	});

	it("counts the VIEWER's assets, not the screen player's", () => {
		expect(words(draw(CHOOSING, ALICE))).toContain('2 of your assets need marginalia');
		expect(words(draw(CHOOSING, CAROL))).toContain('1 of your assets needs marginalia');
	});

	it('is not drawn with nothing at risk: never an empty "While you wait"', () => {
		for (const viewer of [BOB, DAVE, null]) {
			const html = draw(CHOOSING, viewer);
			expect(html).not.toContain('While you wait');
			expect(html).not.toContain(OWN_MOVE);
		}
	});

	it("is not drawn on the chooser's own screen, which has no such row", () => {
		const html = draw({ step: null, active: ALICE }, ALICE);
		expect(html).not.toContain('marginalia');
	});

	it('is drawn under the ordering copy too', () => {
		const html = draw(PLACE, ALICE);
		expect(words(html.slice(html.indexOf(OWN_MOVE)))).toContain('2 of your assets need marginalia');
	});
});

describe('ordering the unranked players (the game waits on the top player)', () => {
	const own = draw(PLACE, DAVE);

	it.each([
		['alice, ranked second', ALICE],
		['bob, who is being ordered', BOB],
		['a spectator', null],
	])("draws %s the top player's own screen, in a switch that greys it", (_n, viewer) => {
		const copy = draw(PLACE, viewer, []);
		expect(switchOf(copy)).toBe('true');
		expect(switchOf(own)).toBe('false');
		expect(normalise(copy)).toBe(normalise(draw(PLACE, DAVE, [])));
	});

	it('draws a real form, so the comparison covers something: arrows, a Confirm order button, the top player\'s "You"', () => {
		const t = words(own);
		expect(t).toContain('You top the track, so you choose their order.');
		expect(own).toContain('Move bob up');
		expect(own).toContain('Move carol down');
		expect(t).toContain('Confirm order');
		// The copy says the same, drawn as dave: his arrows and button are there, to be greyed out.
		const copy = draw(PLACE, ALICE, []);
		expect(words(copy)).toContain('You top the track, so you choose their order.');
		expect(copy).toContain('Move bob up');
		expect(words(copy)).toContain('Confirm order');
		expect(words(copy)).not.toContain('dave tops the track');
	});

	it('draws the board as the top player: the unspent line is dave\'s, so it says "you" on alice\'s phone', () => {
		// dave holds an ANY card and alice none, so the line reads "you" only when drawn as dave.
		const unspent = (html: string) => words(html).match(/Unspent[^]*?How the rankings work/)?.[0] ?? '';
		expect(unspent(draw(PLACE, DAVE, []))).toContain('you');
		expect(unspent(draw(PLACE, ALICE, []))).toContain('you');
		expect(unspent(draw(PLACE, ALICE, []))).not.toContain('dave');
	});
});

// Declare waits on everyone not yet done. bob and dave hold an ANY card to place; alice and carol hold none, so
// the server counts them done without a tap and they have no button (owner, 2026-12-08: they are watchers).
const DECLARE: Seed = { step: 'declare_power', active: null };

describe('declare: a player with no ANY card to place watches the first player still owing', () => {
	const own = draw(DECLARE, BOB, []);

	it.each([
		['alice, who holds no ANY card', ALICE],
		['carol, who holds none either', CAROL],
		['a spectator', null],
	])("draws %s bob's own screen, in a switch that greys it", (_n, viewer) => {
		const copy = draw(DECLARE, viewer, []);
		expect(switchOf(copy)).toBe('true');
		expect(switchOf(own)).toBe('false');
		expect(normalise(copy)).toBe(normalise(own));
	});

	it('draws a real screen, so the comparison covers something: the hand, the button and the board as bob', () => {
		expect(words(own)).toContain("I'm done");
		expect(own).toContain('hand-strip');
		const copy = draw(DECLARE, ALICE, []);
		expect(words(copy)).toContain("I'm done");
		// bob holds the ANY card, so the unspent line reads "you" on his screen and on a copy of it.
		const unspent = (html: string) => words(html).match(/Unspent[^]*?How the rankings work/)?.[0] ?? '';
		expect(unspent(copy)).toContain('you');
		expect(unspent(copy)).not.toContain('bob');
	});

	it('keeps a player who still has a card to place on their own screen, whether or not they have tapped done', () => {
		// bob and dave still owe: bob is first, so dave watches no one; both have a button.
		for (const viewer of [BOB, DAVE]) {
			const html = draw(DECLARE, viewer);
			expect(switchOf(html)).toBe('false');
			expect(html).not.toContain(OWN_MOVE);
		}
		// dave taps "Done ✓ (tap to undo)": the game no longer waits on him, but he can still undo it, so he
		// keeps his own screen. Keyed on the done flag alone he would get a copy.
		const done = draw({ ...DECLARE, done: [DAVE] }, DAVE, []);
		expect(switchOf(done)).toBe('false');
		expect(words(done)).toContain('Done ✓ (tap to undo)');
	});

	it("draws the viewer's own marginalia move below the copy, with the count, as in choosing", () => {
		const html = draw(DECLARE, ALICE);
		expect(html).toContain(OWN_MOVE);
		expect(words(html.slice(html.indexOf(OWN_MOVE)))).toContain('2 of your assets need marginalia');
		expect(words(copyPart(html))).not.toContain('marginalia');
		// bob, who has a card to place, has his own screen and no such block.
		expect(draw(DECLARE, BOB)).not.toContain(OWN_MOVE);
	});
});

describe('closing draws no copy', () => {
	it('every viewer keeps their own screen, whoever is still owed', () => {
		for (const viewer of [ALICE, BOB, CAROL, DAVE, null]) {
			const html = draw({ step: 'closing', active: null }, viewer);
			expect(html).not.toContain('data-watching="true"');
			expect(html).not.toContain(OWN_MOVE);
			expect(html).not.toContain('While you wait');
		}
	});
});

// The copy's start after your own claim, and the echo-first order, are timing, which a server render can't reach:
// the gate is pinned in lib/prologue/claimGate.test.ts and the wiring is driven in the browser
// (tests/e2e/prologue_copy.spec.ts).
describe('a copy does nothing (the belt over copyGuard)', () => {
	const SRC = readFileSync(join(__dirname, 'PrologueView.svelte'), 'utf8');

	it('the claim, the confirm and the reorder each stop when the screen is a copy', () => {
		expect(SRC).toMatch(/function openClaimModal[\s\S]{0,200}if \(copy \|\|/);
		expect(SRC).toMatch(/async function submitSetAsides[\s\S]{0,200}if \(copy \|\|/);
		expect(SRC).toMatch(/onReorder=\{\(next\) => \{[\s\S]{0,200}if \(!copy\)/);
	});
});
