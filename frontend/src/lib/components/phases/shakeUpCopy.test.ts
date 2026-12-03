import { afterAll, describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';
import ShakeUpView from './ShakeUpView.svelte';
import type {
	Asset, DiceRoll, Game, Player, Ranking, RollParticipant, ShakeUpSnapshot, ShakeUpSpend,
} from '$lib/api';

// Round 16: every player sees one screen. In the Shake-Up the player the game waits on sees their
// own live screen, and everyone else sees a copy of the FIRST waiting player's, drawn AS them (their
// tokens, their words, "you" included): grey (`data-watching`) and inert (copyGuard), neither of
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
	({ id, game_id: 1, display_name: name, seat_order: id, token_color: null, is_facilitator: id === 1 }) as unknown as Player;
const PLAYERS = [player(ALICE, 'alice'), player(BOB, 'bob'), player(CAROL, 'carol'), player(DAVE, 'dave')];
// The game's category is esteem, so these rankings give the token pools their turn order (an empty roster
// would leave the frame out of every comparison below).
const RANKINGS = PLAYERS.map((p, i) => ({ id: i + 1, game_id: 1, player_id: p.id, category: 'esteem', rank: i + 1 })) as Ranking[];

const note = (id: number) => ({ id, text: 'a note', is_torn: false });
const peer = (id: number, owner_id: number, name: string, notes: number): Asset =>
	({
		id, name, owner_id, asset_type: 'peer', is_destroyed: false, is_main_character: false, is_leveraged: false,
		secret_count: 0, marginalia: Array.from({ length: notes }, (_, i) => note(id * 10 + i)),
	}) as unknown as Asset;
// alice's and bob's peers are each at risk (one note), carol's is not: whose red is drawn says whose
// screen the cards are on.
const ASSETS = [peer(10, ALICE, 'Mara', 1), peer(11, BOB, 'Tibor', 1), peer(12, CAROL, 'Ines', 3), peer(13, ALICE, 'Hale', 3)];

const OPTIONS = [
	{ Key: 'take_peer', Category: 'esteem', Description: 'Take a peer asset.', NeedsAsset: true, NeedsMarginalia: false, BumpsTrack: '' },
	{ Key: 'bump_power', Category: 'esteem', Description: 'Bump up on power.', NeedsAsset: false, NeedsMarginalia: false, BumpsTrack: 'power' },
];
const GAME = {
	id: 1, join_code: 'ABC123', created_at: '', facilitator_id: 1, phase: 'shake_up', current_row: 14,
	focus_player_id: null, ending_mode: null, ending_vote_open: false, dummy_token_mode: 'static',
	prologue_ranking_step: null, shake_up_category: 'esteem', shake_up_step: 2, throne_established: false,
} as unknown as Game;

const spendBy = (player_id: number, target: number | null = 12): ShakeUpSpend =>
	({
		id: 50, game_id: 1, player_id, category: 'esteem', option_key: 'take_peer', target_asset_id: target,
		target_marginalia_id: null, target_player_id: null, target_title_id: null, title_flavor: null,
		base_cost: 1, final_cost: null, committed_at: null, abandoned_at: null, applied: false, created_at: '',
	}) as ShakeUpSpend;

type Tokens = Record<number, number>;
const tokensRows = (t: Tokens) => PLAYERS.map((p) => ({ id: p.id, shake_up_tokens: t[p.id] ?? 0 }));

function announceStep(actor: number, t: Tokens): ShakeUpSnapshot {
	return { phase: 'shake_up', shake_up_category: 'esteem', shake_up_step: 2, tokens: tokensRows(t), options: OPTIONS as never, current_actor: actor };
}
function spendStep(o: {
	spender: number; t: Tokens; pending?: number[]; raised?: number[]; passed?: number[];
}): ShakeUpSnapshot {
	const pending = o.pending ?? [];
	return {
		phase: 'shake_up', shake_up_category: 'esteem', shake_up_step: 2, tokens: tokensRows(o.t), options: OPTIONS as never,
		open_spend: {
			spend: spendBy(o.spender),
			round: 1,
			round_open: pending.length > 0,
			extra: (o.raised ?? []).length,
			cant_afford: 5,
			// A raise is a resolved round's pick: the old screen listed each one.
			rounds: (o.raised ?? []).length === 0 ? [] : [{
				round: 1, start_extra: 0, end_extra: (o.raised ?? []).length,
				picks: (o.raised ?? []).map((pid) => ({
					player_id: pid, move: 1, raise: 1, lower: 0, counter: 0, counter_against: '' as const, spent: 1, kept: 0,
				})),
			}],
			picked_ids: o.passed ?? [],
			my_pick: null,
			pending_reactor_ids: pending,
			commit_ready: pending.length === 0,
		},
	};
}

const ROLL = {
	id: 9, game_id: 1, plan_id: null, row_number: 14, is_shake_up: true, shake_up_category: 'esteem',
	actor_id: ALICE, difficulty: 0, adjusted_difficulty: null, result: null, outcome: null, stage: 'leverage',
} as unknown as DiceRoll;
function rollStep(): { snapshot: ShakeUpSnapshot; roll: DiceRoll } {
	return {
		snapshot: { phase: 'shake_up', shake_up_category: 'esteem', shake_up_step: 1, tokens: tokensRows({}), options: OPTIONS as never, current_roller_id: ALICE },
		roll: ROLL,
	};
}

/** One viewer's Shake-Up, as the table draws it. */
function draw(snapshot: ShakeUpSnapshot, viewer: number, extra: { roll?: DiceRoll } = {}): string {
	const step = snapshot.shake_up_step ?? 2;
	return render(ShakeUpView, {
		props: {
			gameID: '1', game: { ...GAME, shake_up_step: step }, players: PLAYERS, assets: ASSETS, rankings: RANKINGS,
			currentPlayerID: viewer, snapshot,
			activeRoll: extra.roll ?? null, activeRollDice: [],
			activeRollParticipants: extra.roll ? [{ roll_id: 9, player_id: ALICE, intent: 'aid', is_ready: false } as RollParticipant] : [],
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

/** What a copy may differ in, taken out of both sides: the switch itself, native `disabled` and the
 *  markers copyGuard sets, the ids Svelte numbers per render, and comments. */
function normalise(html: string): string {
	return html
		.replace(/<!--[\s\S]*?-->/g, '')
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
const words = (html: string) => html.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const switchOf = (html: string) => html.match(/<div data-watching="(true|false)">/)?.[1];
/** The copy's own markup: everything before a viewer's own move. */
const copyPart = (html: string) => openStep(html).split('<div data-watching="off"')[0];
const ownMove = (html: string) => (html.includes('<div data-watching="off"') ? html.slice(html.indexOf('<div data-watching="off"')) : '');

describe('a spender about to announce (the game waits on the player whose turn it is)', () => {
	const snap = announceStep(ALICE, { [ALICE]: 2, [BOB]: 3, [CAROL]: 0, [DAVE]: 1 });
	const own = draw(snap, ALICE);

	it.each([['bob, holding tokens', BOB], ['carol, with none', CAROL], ['dave', DAVE]])('draws %s the actor\'s own screen, in a switch that greys it', (_n, viewer) => {
		const copy = draw(snap, viewer);
		expect(switchOf(copy)).toBe('true');
		expect(switchOf(own)).toBe('false');
		expect(normalise(openStep(copy))).toBe(normalise(openStep(own)));
	});

	it('draws a real form, so the comparison covers something', () => {
		const t = words(openStep(own));
		expect(t).toContain('Pick one option. It costs one token.');
		expect(t).toContain('Take a peer asset');
		expect(t).toContain('Announce');
	});

	it('says nothing of the viewer\'s own tokens or turn, and offers no reaction of their own (nothing to react to)', () => {
		for (const viewer of [BOB, CAROL, DAVE]) {
			const copy = draw(snap, viewer);
			expect(words(openStep(copy))).not.toMatch(/You have no tokens|Players take turns in reverse rank/);
			expect(copy).not.toContain('data-watching="off"');
		}
	});
});

describe('the reaction window (the game waits on the reactors still to react)', () => {
	// alice announced; bob has tokens and hasn't reacted; carol holds none; dave reacted already.
	const snap = spendStep({ spender: ALICE, t: { [ALICE]: 1, [BOB]: 2, [CAROL]: 0, [DAVE]: 4 }, pending: [BOB], passed: [DAVE] });
	const own = draw(snap, BOB);

	it('draws the reactor\'s screen live for the reactor', () => {
		expect(switchOf(own)).toBe('false');
		const t = words(own);
		expect(t).toContain('alice announced: Take a peer asset');
		expect(t).toContain('Each token of yours you spend raises or lowers it by one');
		expect(own).toContain('aria-label="Raise the cost by 1, costs you 1 token"');
		expect(own).not.toContain('data-watching="off"');
	});

	it.each([['alice, the spender', ALICE], ['carol, with no tokens', CAROL]])('draws %s a copy of the reactor\'s screen, in the reactor\'s words', (_n, viewer) => {
		const copy = draw(snap, viewer);
		expect(switchOf(copy)).toBe('true');
		expect(normalise(openStep(copy))).toBe(normalise(openStep(own)));
		// The reactor's words, not "You have no tokens left to react with" (carol's own) or a spender's Commit.
		expect(words(openStep(copy))).toContain('Each token of yours you spend raises or lowers it by one');
		expect(words(openStep(copy))).not.toMatch(/no tokens left to react with|Commit/);
		expect(copy).not.toContain('data-watching="off"');
	});

	it('draws a viewer who already reacted the copy, and their own reaction below it', () => {
		const copy = draw(snap, DAVE);
		expect(switchOf(copy)).toBe('true');
		// The copy part is the reactor\'s screen as it is, with the reactor's own state (bob has not passed).
		expect(normalise(copyPart(copy))).toBe(normalise(openStep(own)));
		// Below it, dave's own: his sub-heading, live (its own switch, 'off'), and HIS state: he let it stand.
		const mine = ownMove(copy);
		expect(mine).toContain('<div data-watching="off"');
		expect(words(mine)).toContain('Your move');
		expect(mine).toContain('aria-label="You let it stand"');
		expect(mine).toContain('aria-label="Raise the cost by 1, costs you 1 token"');
	});

	it('draws the reactor\'s screen as the first pending reactor when several are pending', () => {
		const two = spendStep({ spender: ALICE, t: { [ALICE]: 1, [BOB]: 2, [CAROL]: 2, [DAVE]: 0 }, pending: [CAROL, BOB] });
		// The copy is carol's (first in the server's list) for alice; bob and carol each have their own live screen.
		expect(switchOf(draw(two, ALICE))).toBe('true');
		expect(switchOf(draw(two, BOB))).toBe('false');
		expect(switchOf(draw(two, CAROL))).toBe('false');
		expect(normalise(openStep(draw(two, ALICE)))).toBe(normalise(openStep(draw(two, CAROL))));
	});
});

describe('the commit (the game waits on the spender)', () => {
	describe('a raised cost the spender can pay', () => {
		const snap = spendStep({ spender: ALICE, t: { [ALICE]: 2, [BOB]: 1, [CAROL]: 0, [DAVE]: 0 }, raised: [BOB] });
		const own = draw(snap, ALICE);

		it('is the spender\'s own: pay or abandon', () => {
			expect(switchOf(own)).toBe('false');
			expect(words(own)).toContain('Pay 1 more token');
			expect(words(own)).toContain('Abandon');
		});

		it.each([['carol, with no tokens', CAROL], ['dave, with none', DAVE]])('draws %s a copy of it, buttons and all', (_n, viewer) => {
			const copy = draw(snap, viewer);
			expect(switchOf(copy)).toBe('true');
			expect(normalise(openStep(copy))).toBe(normalise(openStep(own)));
			expect(copy).not.toContain('data-watching="off"');
		});

		// The gate has closed, so the cost is fixed (owner, 2026-12-03): bob, who still holds a
		// token, gets the copy and nothing of his own below it. The server would refuse his raise.
		it('draws bob, who still holds a token, a plain copy: no move of his own', () => {
			const copy = draw(snap, BOB);
			expect(normalise(copyPart(copy))).toBe(normalise(openStep(own)));
			expect(ownMove(copy)).toBe('');
			expect(copy).not.toContain('Your move');
			expect(copy).not.toMatch(/aria-label="(Raise|Lower) the cost/);
		});
	});

	describe('a raised cost the spender can\'t afford', () => {
		// alice has no token left; bob has five. The copy is alice's screen: HER pool, not the viewer's.
		const snap = spendStep({ spender: ALICE, t: { [ALICE]: 0, [BOB]: 5, [CAROL]: 3, [DAVE]: 0 }, raised: [BOB] });
		it('says what the spender has, to every viewer', () => {
			for (const viewer of [ALICE, BOB, CAROL]) {
				const t = words(copyPart(draw(snap, viewer)));
				expect(t, `as viewer ${viewer}`).toContain('you only have 0 tokens left');
				expect(t, `as viewer ${viewer}`).not.toContain('Pay ');
			}
		});
	});

	describe('an unchanged cost', () => {
		const snap = spendStep({ spender: ALICE, t: { [ALICE]: 1, [BOB]: 0, [CAROL]: 2, [DAVE]: 0 } });
		it('draws the spender\'s Commit for everyone, and no reaction of carol\'s below it (the gate is closed)', () => {
			const own = draw(snap, ALICE);
			expect(words(own)).toContain('Commit');
			const copy = draw(snap, BOB);
			expect(normalise(copyPart(copy))).toBe(normalise(openStep(own)));
			expect(ownMove(copy)).toBe('');
			expect(ownMove(draw(snap, CAROL))).toBe('');
			expect(draw(snap, CAROL)).not.toMatch(/aria-label="(Raise|Lower) the cost/);
		});
	});
});

describe('the roll for tokens', () => {
	const { snapshot, roll } = rollStep();
	const own = draw(snapshot, ALICE, { roll });

	it('draws the roller\'s own leverage screen for a watcher, drawn as the roller', () => {
		for (const viewer of [BOB, CAROL]) {
			const copy = draw(snapshot, viewer, { roll });
			expect(switchOf(copy)).toBe('true');
			expect(normalise(openStep(copy))).toBe(normalise(openStep(own)));
		}
		const t = words(openStep(own));
		expect(t).toContain('Leverage from your retinue');
		expect(t).toContain('Roll the dice');
		expect(words(openStep(draw(snapshot, BOB, { roll })))).not.toContain('is rolling for');
	});

	it('draws the red on the roller\'s own at-risk card, in the copy as on their own screen', () => {
		const marks = (html: string) => (html.match(/\bat-risk\b/g) ?? []).length;
		expect(marks(openStep(own))).toBeGreaterThan(0);
		expect(marks(openStep(draw(snapshot, BOB, { roll })))).toBe(marks(openStep(own)));
	});
});

describe('the cards a copy draws are the screen player\'s', () => {
	it('puts the at-risk red on the reactor\'s own asset when it is the target, in a copy as on their own screen', () => {
		// alice spends on bob's Tibor, which is at risk (one note). It is bob's own screen that draws the
		// red (only your own); dave's copy of it draws bob's, and carol's too, not their own (none at risk).
		const snap = spendStep({ spender: ALICE, t: { [ALICE]: 1, [BOB]: 1, [CAROL]: 0, [DAVE]: 1 }, pending: [BOB] });
		snap.open_spend!.spend = spendBy(ALICE, 11);
		const marks = (html: string) => (html.match(/\bat-risk\b/g) ?? []).length;
		expect(marks(openStep(draw(snap, BOB)))).toBeGreaterThan(0);
		for (const viewer of [ALICE, CAROL, DAVE]) expect(marks(copyPart(draw(snap, viewer)))).toBe(marks(openStep(draw(snap, BOB))));
	});
});

// copyGuard marks a control inert only if it carries no `aria-disabled` of its own, and the cost-floor
// Lower button always renders one. A copy's Lower must say "true" itself, or assistive tech announces
// a button that does nothing as available. (`normalise` strips the attribute, so the comparisons above
// can't see it.)
describe('the Lower button in a copy', () => {
	const lower = (html: string) => html.match(/<button[^>]*aria-label="Lower the cost by 1[^>]*>/g) ?? [];
	// carol raised the cost to 2, so the floor is not what disables Lower here.
	const snap = spendStep({ spender: ALICE, t: { [ALICE]: 1, [BOB]: 2, [CAROL]: 0, [DAVE]: 4 }, pending: [BOB], raised: [CAROL], passed: [DAVE] });

	it('says it is disabled in a copy, though the cost is above the floor', () => {
		const buttons = lower(openStep(draw(snap, ALICE)));
		expect(buttons).toHaveLength(1);
		expect(buttons[0]).toContain('aria-disabled="true"');
	});

	it('says it is available on the reactor\'s own screen, and in a viewer\'s own move under a copy', () => {
		expect(lower(openStep(draw(snap, BOB)))[0]).toContain('aria-disabled="false"');
		const mine = lower(ownMove(draw(snap, DAVE)));
		expect(mine).toHaveLength(1);
		expect(mine[0]).toContain('aria-disabled="false"');
	});
});

describe('a step with no one to act', () => {
	const none = (): ShakeUpSnapshot => ({ phase: 'shake_up', shake_up_category: 'esteem', shake_up_step: 2, tokens: tokensRows({}), options: OPTIONS as never });

	it('says nobody has a token once the snapshot is in and every pool is empty', () => {
		expect(words(draw(none(), BOB))).toContain('Nobody has a token left');
	});

	it('does not say so while a pool still holds a token (the gap between a commit and the next refresh)', () => {
		const snap = { ...none(), tokens: tokensRows({ [CAROL]: 1 }) };
		expect(words(draw(snap, BOB))).not.toContain('Nobody has a token left');
		expect(words(draw(snap, BOB))).toContain('Waiting for the next move');
	});
});
