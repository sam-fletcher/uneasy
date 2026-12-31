import { afterAll, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render } from 'svelte/server';
import ShakeUpView from './ShakeUpView.svelte';
import type {
	Asset,
	DiceRoll,
	Game,
	Player,
	Ranking,
	RollParticipant,
	ShakeUpPickView,
	ShakeUpRoundView,
	ShakeUpSnapshot,
	ShakeUpSpend,
} from '#lib/api/index.js';
import { linesIn, pipRowsIn } from '#lib/components/shared/lineTestKit.js';
import { text as words } from '#lib/testing/html.js';
import { usesClass } from '../shared/cssTestKit';

// Round 16: every player sees one screen. In the Shake-Up the player the game waits on sees their
// own live screen, and everyone else sees a copy of the FIRST waiting player's, drawn AS them (their
// tokens, their instructions, "you" included, and their name where the words say whose): grey (`data-watching`) and inert (copyGuard), neither of
// which the server markup carries. So for each step: set the copy beside the waiting player's own
// screen and the only differences are what the switch and the guard add. A viewer's own reaction
// (an out-of-turn adjust or pass the server would still accept) is drawn BELOW the copy, live, in
// its own `data-watching='off'` wrapper.
//
// svelte/server runs no effects, so what is pinned is each step's words and structure for each
// viewer (`snapshot` seeds the state the table would have fetched); typing, pressing and the
// emitted requests belong to the browser (tests/e2e/shake_up_copy.spec.ts).

// A server render still runs onDestroy, which removes the view's window listeners. The renders below
// happen while the describes are collected, so the stub is set here and not in a beforeAll.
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
		display_name: name,
		seat_order: id,
		token_color: null,
		is_facilitator: id === 1,
	}) as unknown as Player;
const PLAYERS = [player(ALICE, 'alice'), player(BOB, 'bob'), player(CAROL, 'carol'), player(DAVE, 'dave')];
// The game's category is esteem, so these rankings give the token pools their turn order (an empty roster
// would leave the frame out of every comparison below).
const RANKINGS = PLAYERS.map((p, i) => ({
	id: i + 1,
	game_id: 1,
	player_id: p.id,
	category: 'esteem',
	rank: i + 1,
})) as Ranking[];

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
// alice's and bob's peers are each at risk (one note), carol's is not: whose red is drawn says whose
// screen the cards are on.
const ASSETS = [
	peer(10, ALICE, 'Mara', 1),
	peer(11, BOB, 'Tibor', 1),
	peer(12, CAROL, 'Ines', 3),
	peer(13, ALICE, 'Hale', 3),
];

const OPTIONS = [
	{
		Key: 'take_peer',
		Category: 'esteem',
		Description: 'Take a peer asset.',
		NeedsAsset: true,
		NeedsMarginalia: false,
		BumpsTrack: '',
	},
	{
		Key: 'bump_power',
		Category: 'esteem',
		Description: 'Bump up on power.',
		NeedsAsset: false,
		NeedsMarginalia: false,
		BumpsTrack: 'power',
	},
];
const GAME = {
	id: 1,
	join_code: 'ABC123',
	created_at: '',
	facilitator_id: 1,
	phase: 'shake_up',
	current_row: 14,
	focus_player_id: null,
	ending_mode: null,
	dummy_token_mode: 'static',
	prologue_ranking_step: null,
	shake_up_category: 'esteem',
	shake_up_step: 2,
	throne_established: false,
} as unknown as Game;

const spendBy = (player_id: number, target: number | null = 12): ShakeUpSpend =>
	({
		id: 50,
		game_id: 1,
		player_id,
		category: 'esteem',
		option_key: 'take_peer',
		target_asset_id: target,
		target_marginalia_id: null,
		target_player_id: null,
		target_title_id: null,
		title_flavor: null,
		base_cost: 1,
		final_cost: null,
		committed_at: null,
		abandoned_at: null,
		applied: false,
		created_at: '',
	}) as ShakeUpSpend;

type Tokens = Record<number, number>;
/** `act` is what each player rolled for the act; left out, it is what they hold now (nothing spent yet). */
const tokensRows = (t: Tokens, act: Tokens = t) =>
	PLAYERS.map((p) => ({ id: p.id, shake_up_tokens: t[p.id] ?? 0, act_tokens: Math.max(act[p.id] ?? 0, t[p.id] ?? 0) }));

function announceStep(actor: number, t: Tokens, act?: Tokens): ShakeUpSnapshot {
	return {
		phase: 'shake_up',
		shake_up_category: 'esteem',
		shake_up_step: 2,
		tokens: tokensRows(t, act),
		options: OPTIONS as never,
		current_actor: actor,
	};
}
const pickOf = (player_id: number, move: number, start = 0, spent: number | null = null, cant = 3): ShakeUpPickView => {
	const raise = move > 0 ? Math.min(move, cant - start) : 0;
	const lower = move < 0 ? Math.min(-move, start) : 0;
	const counter = Math.abs(move) - raise - lower;
	return {
		player_id,
		move,
		raise,
		lower,
		counter,
		counter_against: counter === 0 ? '' : move > 0 ? 'lowers' : 'raises',
		spent,
		kept: 0,
	};
};

/** A spend with the reaction window open (anyone in `pending`) or closed (nobody). `rounds` are the
 *  finished ones; `passed` have picked in the open round (ids only, as the server sends them);
 *  `myPick` is the viewer's own, which only they are ever sent. */
function spendStep(o: {
	spender: number;
	t: Tokens;
	pending?: number[];
	passed?: number[];
	extra?: number;
	round?: number;
	rounds?: ShakeUpRoundView[];
	myPick?: ShakeUpPickView | null;
	cant?: number;
	act?: Tokens;
	/** The asset the spend aims at: carol's Ines, unless a test says. */
	target?: number;
}): ShakeUpSnapshot {
	const pending = o.pending ?? [];
	return {
		phase: 'shake_up',
		shake_up_category: 'esteem',
		shake_up_step: 2,
		tokens: tokensRows(o.t, o.act),
		options: OPTIONS as never,
		open_spend: {
			spend: spendBy(o.spender, o.target),
			title_name: null,
			round: o.round ?? 1,
			round_open: pending.length > 0,
			extra: o.extra ?? 0,
			cant_afford: o.cant ?? (o.t[o.spender] ?? 0) + 1,
			rounds: o.rounds ?? [],
			picked_ids: o.passed ?? [],
			my_pick: o.myPick ?? null,
			pending_reactor_ids: pending,
			commit_ready: pending.length === 0,
		},
	};
}

/** One viewer's Shake-Up, as the table draws it. */
function draw(snapshot: ShakeUpSnapshot, viewer: number, extra: { roll?: DiceRoll } = {}): string {
	const step = snapshot.shake_up_step ?? 2;
	return render(ShakeUpView, {
		props: {
			gameID: '1',
			game: { ...GAME, shake_up_step: step },
			players: PLAYERS,
			assets: ASSETS,
			rankings: RANKINGS,
			currentPlayerID: viewer,
			snapshot,
			activeRoll: extra.roll ?? null,
			activeRollDice: [],
			activeRollParticipants: extra.roll
				? [{ roll_id: 9, player_id: ALICE, intent: 'aid', is_ready: false } as RollParticipant]
				: [],
			waitingOn: { waitees: [] },
		},
	}).body;
}

/** The whole screen from the frame's switch on: the act track, the rules and the token pools (whose roster
 *  is drawn as the screen player, "You" included), then the open step. A copy and the screen player's own
 *  must match from here to the end; only what the viewer may not see, or their own move below, may differ. */
function openStep(html: string): string {
	return html.slice(html.indexOf('<div data-watching='));
}

/** What a copy may differ in, taken out of both sides: the switch itself, the pip rows (the screen player's
 *  own row is dotted on a copy, pinned by its own tests), native `disabled` and the markers copyGuard sets, the ids Svelte numbers per render, and comments. */
function normalise(html: string): string {
	return html
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/<ul class="pip-rows[^"]*">[\s\S]*?<\/ul>/g, '')
		.replace(/<div data-watching="(true|false)">/g, '<div data-watching="x">')
		.replace(/ aria-disabled="[^"]*"/g, '')
		.replace(/ tabindex="-?\d+"/g, '')
		.replace(/ data-copy-inert/g, '')
		.replace(/\b(id|for|aria-describedby|aria-labelledby)="[^"]*"/g, '$1=""')
		.replace(/class="([^"]*?) *"/g, 'class="$1"')
		.replace(/\s+/g, ' ')
		.trim()
		.replace(/( ?<\/div>)+$/, ''); // the closers of the switch and the view, which a cut-off copy part lacks
}
const switchOf = (html: string) => html.match(/<div data-watching="(true|false)">/)?.[1];
/** The copy's own markup: everything before a viewer's own move. */
const copyPart = (html: string) => openStep(html).split('<div data-watching="off"')[0];

// The rules' words are drawn only once a disclosure is opened, which a server render never does, so
// their wording is pinned in the source: the option list's last sentence (owner ruling 2026-12-03),
// and the sealed-round paragraph that About the Shake-Up used to carry (deleted with the announce line).
describe("the rules' words (What can happen?, About the Shake-Up)", () => {
	const SRC = readFileSync(join(__dirname, 'ShakeUpView.svelte'), 'utf8');

	it("ends the option list with the reworded sentence, not the book's turn-order line", () => {
		expect(SRC).toContain('Players take turns making a choice until everyone is out.');
		expect(SRC).not.toContain('Turn order loops until everyone is out.');
	});

	it('keeps the sealed-round paragraph out of About the Shake-Up', () => {
		expect(SRC).not.toContain('After a choice is announced');
	});

	it('draws the token line once, above the tabs, and the tabs hold only the option lists (owner, 2026-12-04)', () => {
		expect(SRC.match(/\{BUFFET_ALWAYS\}/g)).toHaveLength(1);
		expect(SRC).not.toMatch(/\balways:/);
		expect(SRC).toContain('<BuffetTabs tabs={buffetTabs}');
	});

	it('is one explainer, under the act track: About the Shake-Up, with What can happen? as its sub-heading', () => {
		expect(SRC.match(/<HelpDisclosure\b/g)).toHaveLength(1);
		expect(SRC.indexOf('class="act-tracker')).toBeLessThan(SRC.indexOf('title="About the Shake-Up"'));
		expect(SRC).toContain('<h3 class="sub-heading">What can happen?</h3>');
		expect(usesClass(SRC, 'explainers')).toBe(false);
	});
});

describe('a spender about to announce (the game waits on the player whose turn it is)', () => {
	const snap = announceStep(ALICE, { [ALICE]: 2, [BOB]: 3, [CAROL]: 0, [DAVE]: 1 });
	const own = draw(snap, ALICE);

	it.each([
		['bob, holding tokens', BOB],
		['carol, with none', CAROL],
		['dave', DAVE],
	])("draws %s the actor's own screen, in a switch that greys it", (_n, viewer) => {
		const copy = draw(snap, viewer);
		expect(switchOf(copy)).toBe('true');
		expect(switchOf(own)).toBe('false');
		expect(normalise(openStep(copy))).toBe(normalise(openStep(own)));
	});

	it('draws a real form, so the comparison covers something', () => {
		const t = words(openStep(own));
		expect(t).not.toContain('Pick one option. It costs one token.');
		expect(t).toContain('Take a peer asset');
		expect(t).toContain('Announce');
	});

	it('names the cost on the announce button, for the chooser and on a copy of their screen', () => {
		for (const viewer of [ALICE, BOB, CAROL]) {
			expect(words(openStep(draw(snap, viewer)))).toContain('Announce: spend 1 token');
		}
	});

	it('draws TOKENS FOR <act> as pips in place of the roster: the chooser first, every token of the act, the clock on their turn', () => {
		// alice rolled 3 and has 2 left; dave rolled 3 and has 1; carol rolled 2 and has none.
		const html = draw(
			announceStep(
				ALICE,
				{ [ALICE]: 2, [BOB]: 3, [CAROL]: 0, [DAVE]: 1 },
				{ [ALICE]: 3, [BOB]: 3, [CAROL]: 2, [DAVE]: 3 },
			),
			BOB,
		);
		const t = words(openStep(html));
		expect(t).toContain('Tokens for Esteem');
		expect(t).not.toContain('Token pools');
		expect(html).not.toContain('class="table-roster');
		const rows = pipRowsIn(html);
		expect(rows.map((r) => r.player)[0]).toBe(ALICE);
		const byPlayer = Object.fromEntries(rows.map((r) => [r.player, r.kinds]));
		expect(byPlayer[ALICE]).toEqual(['full', 'full', 'spent']);
		expect(byPlayer[CAROL]).toEqual(['spent', 'spent']);
		expect(byPlayer[DAVE]).toEqual(['full', 'spent', 'spent']);
		// nobody has a pip going before an option is picked, and the clock is on alice alone
		expect(rows.flatMap((r) => r.kinds)).not.toContain('going');
		expect(html.match(/class="clock-mark/g)?.length).toBe(1);
	});

	it("says nothing of the viewer's own tokens or turn, and offers no reaction of their own (nothing to react to)", () => {
		for (const viewer of [BOB, CAROL, DAVE]) {
			const copy = draw(snap, viewer);
			expect(words(openStep(copy))).not.toMatch(/You have no tokens|Players take turns in reverse rank/);
			expect(copy).not.toContain('data-watching="off"');
		}
	});
});

describe('the reaction window (sealed rounds: the game waits on the reactors who have not picked)', () => {
	// alice announced (one token left after it); bob has 2 and hasn't picked; carol holds none; dave picked already.
	const T = { [ALICE]: 1, [BOB]: 2, [CAROL]: 0, [DAVE]: 4 };
	const snap = spendStep({ spender: ALICE, t: T, pending: [BOB], passed: [DAVE] });
	const own = draw(snap, BOB);

	it("draws the pending reactor's own screen, live, in the decided order and sections", () => {
		expect(switchOf(own)).toBe('false');
		const t = words(own);
		expect(t).toContain('The choice');
		expect(t).toContain('alice announced: Take a peer asset');
		expect(t).toContain('Tokens for Esteem');
		expect(t).toContain('Change the cost');
		expect(t).not.toMatch(/Token pools|The extra cost|Round|Ready/);
		expect(t.indexOf('The choice')).toBeLessThan(t.indexOf('Tokens for Esteem'));
		expect(t.indexOf('Tokens for Esteem')).toBeLessThan(t.indexOf('Change the cost'));
		expect(own).toContain('data-screen="react"');
		expect(own).toContain('Let it stand');
		expect(own).not.toContain('data-watching="off"');
	});

	it("draws bob's line centred on 0, reaching his two tokens, with alice's pips over what she'd pay", () => {
		const [line] = linesIn(own);
		expect(line).toMatchObject({
			kind: 'round',
			centre: 0,
			reach: 2,
			lo: -2,
			hi: 2,
			land: 0,
			moves: [],
			pips: [1],
			cantAfford: 2,
		});
		// alice holds 1 after announcing: she can pay 1, and CAN'T AFFORD is 2 (cant_afford defaults to pool + 1).
		expect(line.label).toBe('Cost 0 extra. alice can pay up to 1.');
	});

	it("draws pips: the spender's in full, the viewer's own full, and every other reactor's dotted", () => {
		const rows = Object.fromEntries(pipRowsIn(own).map((r) => [r.player, r.kinds]));
		expect(rows[ALICE]).toEqual(['full', 'spent']);
		expect(rows[BOB]).toEqual(['full', 'full']);
		expect(rows[DAVE]).toEqual(['unknown', 'unknown', 'unknown', 'unknown']);
		expect(rows[CAROL]).toEqual([]);
		// the spender first (her choice), then the table's turn order
		expect(pipRowsIn(own)[0].player).toBe(ALICE);
	});

	it.each([
		['alice, the spender', ALICE],
		['carol, with no tokens', CAROL],
	])("draws %s a copy of the reactor's screen, in the reactor's words", (_n, viewer) => {
		const copy = draw(snap, viewer);
		expect(switchOf(copy)).toBe('true');
		expect(normalise(openStep(copy))).toBe(normalise(openStep(own)));
		expect(words(openStep(copy))).not.toMatch(/Commit|Pay |Ready/);
		expect(copy).not.toContain('data-watching="off"');
	});

	it('draws a reactor who has picked their own live screen, with the green undo button, −/+ shut and their move on the line', () => {
		const mine = spendStep({ spender: ALICE, t: T, pending: [BOB], passed: [DAVE], myPick: pickOf(DAVE, -2) });
		const html = draw(mine, DAVE);
		// not a copy: nothing greys it and no guard goes over it
		expect(switchOf(html)).toBe('false');
		const t = words(openStep(html));
		expect(t).toContain('Ready ✓ (tap to undo)');
		expect(t).toContain('You picked: counteract up to 2 raises.');
		expect(html).toMatch(/class="[^"]*\bdone-btn\b[^"]*\bactive\b/);
		expect(html.match(/aria-label="(Decrease|Increase) the move by 1"[^>]*disabled/g)).toHaveLength(2);
		const [line] = linesIn(openStep(html));
		expect(line.moves).toEqual(['dashed:0..-2']);
		// his own row: two held for the counteract, the rest still full; and he is no longer waited on
		expect(Object.fromEntries(pipRowsIn(html).map((r) => [r.player, r.kinds]))[DAVE]).toEqual([
			'full',
			'full',
			'hold',
			'hold',
		]);
		expect(html).not.toContain('the game is waiting on you');
	});

	it.each([
		['alice, the spender', ALICE],
		['carol, with no tokens', CAROL],
	])("draws the copied reactor's own row dotted on %s's copy, like every other reactor's", (_n, viewer) => {
		// bob's own screen shows his tokens as his (full, moving as he sets a move); a copy of it is drawn as
		// bob but may not say what his tokens will do, so his row is as sealed as dave's.
		const rows = Object.fromEntries(pipRowsIn(draw(snap, viewer)).map((r) => [r.player, r.kinds]));
		expect(rows[BOB]).toEqual(['unknown', 'unknown']);
		expect(rows[DAVE]).toEqual(['unknown', 'unknown', 'unknown', 'unknown']);
		expect(rows[ALICE]).toEqual(['full', 'spent']);
	});

	it('keeps every token they rolled for the act: spent ones stay as faint pips, and a player who has run out still shows them', () => {
		// alice rolled 3 (spent 1 on this choice and 1 on an earlier one), bob 4 (2 earlier), carol 2 (both gone), dave 4.
		const act = { [ALICE]: 3, [BOB]: 4, [CAROL]: 2, [DAVE]: 4 };
		const rows = Object.fromEntries(
			pipRowsIn(draw(spendStep({ spender: ALICE, t: T, pending: [BOB], passed: [DAVE], act }), BOB)).map((r) => [
				r.player,
				r.kinds,
			]),
		);
		expect(rows[ALICE]).toEqual(['full', 'spent', 'spent']);
		expect(rows[BOB]).toEqual(['full', 'full', 'spent', 'spent']);
		expect(rows[CAROL]).toEqual(['spent', 'spent']);
		expect(rows[DAVE]).toEqual(['unknown', 'unknown', 'unknown', 'unknown']);
	});

	it('says "Counteract any lowers" on the right when the round opens at CAN\'T AFFORD, where + can only counteract', () => {
		const html = draw(spendStep({ spender: ALICE, t: T, pending: [BOB], extra: 2, cant: 2 }), BOB);
		expect(words(openStep(html))).toContain('Counteract any lowers');
		expect(words(openStep(draw(snap, BOB)))).not.toContain('Counteract any lowers');
	});

	it("never draws one reactor's open pick on anybody else's screen, whatever the snapshot carries", () => {
		// dave's pick as it would sit in HIS snapshot. Everybody else's snapshot has my_pick null; but even a
		// snapshot that leaked it must not reach a copy, which is drawn as bob and ignores `my_pick`.
		const leaked = spendStep({ spender: ALICE, t: T, pending: [BOB], passed: [DAVE], myPick: pickOf(DAVE, -2) });
		for (const viewer of [ALICE, CAROL]) {
			const copy = draw(leaked, viewer);
			expect(switchOf(copy)).toBe('true');
			expect(normalise(openStep(copy)), `as viewer ${viewer}`).toBe(normalise(openStep(own)));
			expect(linesIn(copy)[0].moves).toEqual([]);
			expect(words(copy)).not.toMatch(/Ready ✓|You picked/);
		}
	});

	it("draws the reactor's screen as the first pending reactor when several are pending", () => {
		const two = spendStep({
			spender: ALICE,
			t: { [ALICE]: 1, [BOB]: 2, [CAROL]: 2, [DAVE]: 0 },
			pending: [CAROL, BOB],
			// Nobody who reacts owns it, so their screens and the copy say the same of it.
			target: 10,
		});
		// The copy is carol's (first in the server's list) for alice; bob and carol each have their own live screen.
		expect(switchOf(draw(two, ALICE))).toBe('true');
		expect(switchOf(draw(two, BOB))).toBe('false');
		expect(switchOf(draw(two, CAROL))).toBe('false');
		expect(normalise(openStep(draw(two, ALICE)))).toBe(normalise(openStep(draw(two, CAROL))));
	});

	it('names the owner of a targeted card the copied reactor owns, where their own screen says "Your own"', () => {
		const two = spendStep({
			spender: ALICE,
			t: { [ALICE]: 1, [BOB]: 2, [CAROL]: 2, [DAVE]: 0 },
			pending: [CAROL, BOB],
		});
		expect(words(openStep(draw(two, CAROL)))).toContain('Your own');
		const copy = words(openStep(draw(two, ALICE)));
		expect(copy).not.toContain('Your own');
		expect(copy).toContain('Owned by carol');
	});

	it("draws a stepper that goes as far as the reactor's own tokens, shut at the ends", () => {
		const html = openStep(own);
		expect(html).toContain('data-move="0"');
		// bob holds 2: the line reaches 2 either side, and the counteract word reads "any raises" while the extra is 0
		expect(words(html)).toContain('Counteract any raises');
		expect(words(html)).toContain('Raise');
	});
});

describe('a second round', () => {
	// round 1 started at 0: bob raised 2 (spent 2), alice, the spender, was not part of it; dave countered 1 (spent 1).
	const r1: ShakeUpRoundView = {
		round: 1,
		start_extra: 0,
		end_extra: 1,
		picks: [pickOf(BOB, 2, 0, 2), pickOf(DAVE, -1, 0, 1)],
	};
	const snap = spendStep({
		spender: ALICE,
		t: { [ALICE]: 2, [BOB]: 1, [CAROL]: 0, [DAVE]: 3 },
		pending: [BOB, DAVE],
		rounds: [r1],
		extra: 1,
		round: 2,
	});

	it('draws round 1 finished, then round 2 live, each under its own ROUND heading', () => {
		const html = draw(snap, BOB);
		const t = words(openStep(html));
		expect(t).toContain('Round 1');
		expect(t).toContain('Round 2');
		expect(t.indexOf('Round 1')).toBeLessThan(t.indexOf('Round 2'));
		const [past, live] = linesIn(html);
		expect(past).toMatchObject({ kind: 'past', centre: 0, reach: 2, land: 1, ring: 0 });
		expect(live).toMatchObject({
			kind: 'round',
			centre: 1,
			reach: 1,
			lo: 0,
			hi: 2,
			land: 1,
			pips: [1, 2],
			cantAfford: undefined,
		});
	});

	it('names no round anywhere while there is only one', () => {
		const first = spendStep({ spender: ALICE, t: { [ALICE]: 2, [BOB]: 2 }, pending: [BOB] });
		expect(words(draw(first, BOB))).not.toMatch(/\bround\b/i);
	});

	it("shows what each player spent in round 1 as faint pips, and everyone else's unspent ones dotted", () => {
		const rows = Object.fromEntries(pipRowsIn(draw(snap, BOB)).map((r) => [r.player, r.kinds]));
		expect(rows[BOB]).toEqual(['full', 'spent', 'spent']);
		expect(rows[DAVE]).toEqual(['unknown', 'unknown', 'unknown', 'spent']);
	});
});

describe('the pay screen (the game waits on the spender once the window has closed)', () => {
	describe('a raised cost the spender can pay', () => {
		// round 1 ended at +1; alice holds 2 after announcing.
		const r1: ShakeUpRoundView = { round: 1, start_extra: 0, end_extra: 1, picks: [pickOf(BOB, 1, 0, 1)] };
		const snap = spendStep({
			spender: ALICE,
			t: { [ALICE]: 2, [BOB]: 1, [CAROL]: 0, [DAVE]: 0 },
			rounds: [r1],
			extra: 1,
		});
		const own = draw(snap, ALICE);

		it("is the spender's own: THE EXTRA COST from 0 to what she holds, her pip over the 1, Pay 1 more and Abandon", () => {
			expect(switchOf(own)).toBe('false');
			expect(own).toContain('data-screen="pay"');
			const t = words(own);
			expect(t).toContain('The extra cost');
			expect(t).toContain('Pay 1 more');
			expect(t).toContain('Abandon');
			// the orange "raised cost" notice is gone, and no finished round is drawn on her screen
			expect(t).not.toMatch(/The cost was raised|Round 1|Change the cost/);
			expect(linesIn(own)).toHaveLength(1);
			expect(linesIn(own)[0]).toMatchObject({ kind: 'pay', lo: 0, hi: 2, land: 1, pips: [1], cantAfford: undefined });
			expect(own.match(/action-btn primary/g)).toHaveLength(1);
		});

		it('draws her pips: the one about to be paid hollow, the base cost spent', () => {
			const rows = Object.fromEntries(pipRowsIn(own).map((r) => [r.player, r.kinds]));
			expect(rows[ALICE]).toEqual(['full', 'going', 'spent']);
			// nobody is deciding any more, so another player's unspent pips are no longer dotted
			expect(rows[BOB]).toEqual(['full', 'spent']);
		});

		it.each([
			['carol, with no tokens', CAROL],
			['dave, with none', DAVE],
			['bob, who still holds a token', BOB],
		])('draws %s a copy of it, buttons and all', (_n, viewer) => {
			const copy = draw(snap, viewer);
			expect(switchOf(copy)).toBe('true');
			expect(normalise(openStep(copy))).toBe(normalise(openStep(own)));
			expect(copy).not.toContain('data-watching="off"');
			// the cost is fixed (owner, 2026-12-03): nobody has a move of their own to draw under it
			expect(copy).not.toContain('Your move');
			expect(copy).not.toContain('react-controls');
		});
	});

	describe("a raised cost the spender can't afford", () => {
		// alice has no token left; the cost stands at CAN'T AFFORD (1). The copy is alice's screen: HER pool.
		const snap = spendStep({ spender: ALICE, t: { [ALICE]: 0, [BOB]: 5, [CAROL]: 3, [DAVE]: 0 }, extra: 1 });
		it('says what the spender has: "you" to her, her name in a copy, and offers no Pay', () => {
			const own = words(copyPart(draw(snap, ALICE)));
			expect(own).toContain("more than you committed to — you only have 0 tokens left, so you can't pay it.");
			expect(own).not.toContain('Pay ');
			for (const viewer of [BOB, CAROL]) {
				const t = words(copyPart(draw(snap, viewer)));
				expect(t, `as viewer ${viewer}`).toContain('more than alice committed to');
				expect(t, `as viewer ${viewer}`).toContain("alice has only 0 tokens left and can't pay it.");
				expect(t, `as viewer ${viewer}`).not.toMatch(/than you|you only|you can't/);
				expect(t, `as viewer ${viewer}`).not.toContain('Pay ');
			}
		});
		it("runs her line on to CAN'T AFFORD, which is the large figure", () => {
			expect(linesIn(draw(snap, ALICE))[0]).toMatchObject({
				kind: 'pay',
				lo: 0,
				hi: 1,
				land: 1,
				pips: [],
				cantAfford: 1,
			});
		});
	});

	describe('an unchanged cost', () => {
		const snap = spendStep({ spender: ALICE, t: { [ALICE]: 1, [BOB]: 0, [CAROL]: 2, [DAVE]: 0 } });
		it("draws the spender's Commit for everyone, and no reaction of carol's under it (the window is closed)", () => {
			const own = draw(snap, ALICE);
			expect(words(own)).toContain('Commit');
			const copy = draw(snap, BOB);
			expect(normalise(copyPart(copy))).toBe(normalise(openStep(own)));
			expect(copy).not.toContain('Your move');
			expect(draw(snap, CAROL)).not.toContain('react-controls');
		});
	});
});

describe('a step with no one to act', () => {
	const none = (): ShakeUpSnapshot => ({
		phase: 'shake_up',
		shake_up_category: 'esteem',
		shake_up_step: 2,
		tokens: tokensRows({}),
		options: OPTIONS as never,
	});

	it('says nobody has a token once the snapshot is in and every pool is empty', () => {
		expect(words(draw(none(), BOB))).toContain('Nobody has a token left');
	});

	it('does not say so while a pool still holds a token (the gap between a commit and the next refresh)', () => {
		const snap = { ...none(), tokens: tokensRows({ [CAROL]: 1 }) };
		expect(words(draw(snap, BOB))).not.toContain('Nobody has a token left');
		expect(words(draw(snap, BOB))).toContain('Waiting for the next move');
	});
});

describe('before the first snapshot', () => {
	it('draws no TOKENS FOR rows on the choice screen: with nothing loaded every row would read "none"', () => {
		const html = render(ShakeUpView, {
			props: {
				gameID: '1',
				game: { ...GAME, shake_up_step: 2 },
				players: PLAYERS,
				assets: ASSETS,
				rankings: RANKINGS,
				currentPlayerID: BOB,
				activeRoll: null,
				activeRollDice: [],
				activeRollParticipants: [],
				waitingOn: { waitees: [] },
			},
		}).body;
		expect(words(html)).not.toContain('Tokens for');
		expect(words(html)).not.toMatch(/\bnone\b/);
	});
});
