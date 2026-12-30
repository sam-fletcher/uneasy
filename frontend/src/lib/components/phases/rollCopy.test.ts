import { afterAll, describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';
import MainEventView from './MainEventView.svelte';
import { rollDraft } from '#lib/roll/rollDraft.svelte.js';
import type { Asset, BankedDie, DiceRoll, Game, Player, RollParticipant, RowState } from '#lib/api/index.js';
import { text as words } from '#lib/testing/html.js';

// A plan roll for a player who is readied with no dice left (DECISIONS, Screen anatomy, "Done, but you can
// still change it"): they watch a faded copy of the first waitee's screen, drawn AS that player, and the
// viewer's own draft and banked dice never show on it. A participant readied WITH dice left keeps their own
// screen and the green "Ready ✓"; a bystander is drawn as before. Pressing and the requests a copy must never
// send are the browser's (tests/e2e/roll_footer.spec.ts).

vi.stubGlobal('window', { addEventListener: () => {}, removeEventListener: () => {} });
afterAll(() => vi.unstubAllGlobals());

const ALICE = 1; // the roller
const BOB = 2;
const CAROL = 3;
const DAN = 4; // no part in the roll
const player = (id: number, name: string) =>
	({ id, display_name: name, seat_order: id, token_color: null }) as unknown as Player;
const players = [player(ALICE, 'alice'), player(BOB, 'bob'), player(CAROL, 'carol'), player(DAN, 'dan')];
const game = {
	id: 1,
	phase: 'main_event',
	current_row: 5,
	focus_player_id: ALICE,
	ending_mode: null,
	facilitator_id: ALICE,
} as Game;

const asset = (id: number, name: string, owner_id: number, extra: object = {}) =>
	({
		id,
		name,
		asset_type: 'holding',
		owner_id,
		is_main_character: false,
		is_destroyed: false,
		is_leveraged: false,
		secret_count: 0,
		marginalia: [{ id: id * 10, text: 'a note', is_torn: false }],
		...extra,
	}) as unknown as Asset;
// carol has nothing left to leverage; bob and alice each hold one asset.
const assets = [
	asset(1, 'Alice Hall', ALICE),
	asset(2, 'Bob Mill', BOB),
	asset(3, 'Carol Keep', CAROL, { is_leveraged: true }),
	asset(4, 'Dan Tower', DAN),
];
const roll = {
	id: 9,
	game_id: 1,
	plan_id: null,
	row_number: 5,
	is_shake_up: false,
	actor_id: ALICE,
	difficulty: 3,
	adjusted_difficulty: null,
	result: null,
	outcome: null,
	stage: 'leverage',
} as unknown as DiceRoll;
const part = (player_id: number, is_ready: boolean, intent: RollParticipant['intent'] = null) =>
	({ roll_id: 9, player_id, is_ready, intent }) as RollParticipant;

function draw(
	viewer: number,
	acting: number[],
	participants: RollParticipant[],
	bankedDice: BankedDie[] = [],
	over: Record<string, unknown> = {},
): string {
	const rowState = { kind: 'await_dice_roll', acting_player_ids: acting } as RowState;
	return render(MainEventView, {
		props: {
			game,
			players,
			rankings: [],
			assets,
			currentPlayerID: viewer,
			recordRows: [],
			rowState,
			activeRoll: roll,
			activeRollDice: [],
			activeRollVotes: [],
			activeRollParticipants: participants,
			bankedDice,
			plans: [],
			planTokens: [],
			onPlansChanged: () => {},
			onRollCast: () => {},
			waitingOn: { waitees: [] },
			sceneSetupDraft: null,
			...over,
		},
	}).body;
}
/** The switch around the roll step. */
const switchOf = (html: string) => {
	const before = html.slice(0, html.indexOf('<section class="roll-step'));
	return before.slice(before.lastIndexOf('<div data-watching="')).match(/^<div data-watching="(true|false)"/)?.[1];
};
const step = (html: string) =>
	html.slice(
		html.indexOf('<section class="roll-step'),
		html.indexOf('</section>', html.indexOf('<section class="roll-step')),
	);

// bob still owes; alice and carol are readied; carol has nothing left, alice holds Alice Hall.
const room = [part(ALICE, true, null), part(BOB, false), part(CAROL, true, 'interfere')];

describe('a plan roll, for a player readied with no dice left', () => {
	it('carol watches a faded copy of bob, the first waitee, drawn as bob', () => {
		const html = draw(CAROL, [BOB], room);
		expect(switchOf(html)).toBe('true');
		const t = words(step(html));
		expect(t).toMatch(/Aid Interfere/); // bob's screen: he has still to pick a side
		expect(t).not.toContain('Carol Keep'); // not hers
		expect(t).toMatch(/Pass/); // bob's main button, greyed by the switch
		expect(html).not.toContain('done-btn'); // a copy is of a player still owed, so never green
		expect(t).not.toContain('Ready ✓');
		expect(t).not.toContain('nothing left to add');
	});

	it('the list says why, for her and for everyone', () => {
		for (const viewer of [CAROL, BOB, ALICE]) {
			expect(words(step(draw(viewer, [BOB], room)))).toContain('carol · interfere · no dice left');
		}
	});

	it('moves to the next waitee, live, when the first readies (the server then names pia first)', () => {
		const two = [part(ALICE, false), part(BOB, false), part(CAROL, true, 'interfere')];
		// alice, the roller, is first: her screen has no side to pick and shows her retinue at once.
		expect(words(step(draw(CAROL, [ALICE, BOB], two)))).toContain('Alice Hall');
		// She readies; the server now names bob first, and the copy is bob's (a side to pick, no retinue yet).
		const aliceReadied = [part(ALICE, true), part(BOB, false), part(CAROL, true, 'interfere')];
		const after = words(step(draw(CAROL, [BOB], aliceReadied)));
		expect(after).not.toContain('Alice Hall');
		expect(after).toMatch(/Aid Interfere/);
	});

	it("never shows carol's own leftover draft on bob's screen", () => {
		// She picked a side and ticked assets (hers and bob's ids) before her last die went; none of it is bob's.
		rollDraft.begin(9);
		rollDraft.intent = 'interfere';
		rollDraft.assetIds = new Set([2, 3]);
		try {
			const html = draw(CAROL, [BOB], room);
			expect(switchOf(html)).toBe('true');
			const t = words(step(html));
			expect(t).not.toContain('will be leveraged');
			expect(t).not.toContain('Commit');
			// bob has picked no side on the server, so neither side reads as chosen on his screen: his
			// retinue stays hidden until he picks, which a draft of carol's must not do for him.
			expect(t).not.toContain('Bob Mill');
			expect(step(html)).not.toMatch(/chip[^"]*selected/);
		} finally {
			rollDraft.clearPicks();
		}
	});

	it('the roller readied with nothing left is no exception: alice watches a copy too', () => {
		const spent = [asset(1, 'Alice Hall', ALICE, { is_leveraged: true }), ...assets.slice(1)];
		const html = render(MainEventView, {
			props: {
				game,
				players,
				rankings: [],
				assets: spent,
				currentPlayerID: ALICE,
				recordRows: [],
				rowState: { kind: 'await_dice_roll', acting_player_ids: [BOB] } as RowState,
				activeRoll: roll,
				activeRollDice: [],
				activeRollVotes: [],
				activeRollParticipants: room,
				bankedDice: [],
				plans: [],
				planTokens: [],
				onPlansChanged: () => {},
				onRollCast: () => {},
				waitingOn: { waitees: [] },
				sceneSetupDraft: null,
			},
		}).body;
		expect(switchOf(html)).toBe('true');
		expect(words(step(html))).toMatch(/Aid Interfere/);
	});
});

describe('a plan roll, for everyone else', () => {
	it('a participant readied WITH dice left keeps their own screen and the green button', () => {
		const html = draw(ALICE, [BOB], room); // alice holds Alice Hall
		expect(switchOf(html)).toBe('false');
		expect(html).toMatch(/action-btn primary done-btn active[^>]*>\s*Ready ✓ \(tap to add dice\)/);
		expect(words(step(html))).toContain('Alice Hall');
	});

	it('a player the roll still waits on keeps their own live screen', () => {
		const html = draw(BOB, [BOB], room);
		expect(switchOf(html)).toBe('false');
		expect(words(step(html))).toMatch(/Aid Interfere/);
	});

	it('a bystander who is no participant is drawn as before: their own, no copy', () => {
		const html = draw(DAN, [BOB], room);
		expect(switchOf(html)).toBe('false');
	});
});

// The copy is of the copied player's screen as they would see it, so a Make Demands winner who still owes a
// decision on this roll shows their reminder in place of Ready, not a greyed main button. The plans and the
// winners are public, so the reminder is worked out for the player drawn, never the viewer.
describe('a copy of a Make Demands winner who still owes a decision', () => {
	const target = {
		id: 50,
		plan_type: 'exchange_courtiers',
		status: 'resolving',
		preparer_id: ALICE,
		resolution_data: '{}',
	};
	const demand = {
		id: 51,
		plan_type: 'make_demands',
		status: 'resolved',
		result: 'make',
		preparer_id: DAN,
		targeted_plan_id: 50,
		resolution_data: JSON.stringify({
			make_demands: { draft_choices: [{ option: 'control_leverage', player_id: BOB }] },
		}),
	};
	const withDemand = { plans: [target, demand] };
	const planRoll = { ...roll, plan_id: 50 } as DiceRoll;
	const REMINDER = 'The roll waits for your Make Demands choice';
	// carol is readied with nothing left; bob, the winner, is the first waitee and has not decided.
	const room2 = [part(ALICE, true), part(BOB, false), part(CAROL, true, 'interfere')];

	it('carol\'s copy shows bob\'s reminder, and no main button or "Readying now" line', () => {
		const html = draw(CAROL, [BOB], room2, [], { ...withDemand, activeRoll: planRoll });
		expect(switchOf(html)).toBe('true');
		const t = words(step(html));
		// Whose choice it is, is a fact about bob, so the copy names him (design principle 10).
		expect(t).toMatch(/The roll waits for bob\s*'s Make Demands choice/);
		expect(t).not.toContain(REMINDER);
		expect(t).toMatch(/how many of alice\s*’s assets go onto the roll/);
		expect(t).not.toContain('Readying now rolls the dice.');
		expect(step(html)).not.toMatch(/action-btn primary/);
	});

	it('is the words bob reads on his own screen', () => {
		const own = words(step(draw(BOB, [BOB], room2, [], { ...withDemand, activeRoll: planRoll })));
		expect(own).toContain(REMINDER);
		expect(own).toMatch(/how many of alice\s*’s assets go onto the roll/);
	});

	it("shows the reminder to no one who holds nothing: alice's own screen has none", () => {
		const alice = words(step(draw(ALICE, [BOB], room2, [], { ...withDemand, activeRoll: planRoll })));
		expect(alice).not.toContain(REMINDER);
	});
});
