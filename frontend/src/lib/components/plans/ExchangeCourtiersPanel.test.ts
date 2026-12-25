import { describe, expect, it } from 'vitest';
import { screenOf } from './standInFixture';
import { render } from 'svelte/server';
import { pieceIn } from './pieceTestKit';
import ExchangeCourtiersPanel from './ExchangeCourtiersPanel.svelte';
import { MAR_OPTIONS } from './shared';
import type { PlanContext } from './types';
import { copyContext } from '#lib/plans/copyContext.js';
import { namesUnwrapped, text as htmlText } from '#lib/testing/html.js';

// A seat the game isn't waiting on sees a COPY of the first waiting player's own screen
// (round 16): the panel is drawn as that player (`copyOf`, what PlanPanel does from the
// heading), with nothing of its own for a watcher. Their instructions keep their words; a fact
// about them names them (design principle 10). Who the
// plan is waiting on is the open step's heading's to say ("Waiting on sol — choose how to
// respond to the mar", from plans/stepLabels), so the panel prints no line for it.

const PREPARER = 1;
const TARGET = 2;
const BYSTANDER = 3;
const PLAYERS = [
	{ id: PREPARER, display_name: 'ravi' },
	{ id: TARGET, display_name: 'sol' },
	{ id: BYSTANDER, display_name: 'mel' },
];
// Whole assets, as the table has them: a picker draws a card for each, and a card needs
// its marginalia and counts. A bare { id, name, owner } was enough until a test rendered one.
const peerAsset = (id: number, name: string, owner_id: number) => ({
	id,
	name,
	owner_id,
	asset_type: 'peer',
	is_destroyed: false,
	is_main_character: false,
	is_leveraged: false,
	secret_count: 0,
	marginalia: [] as unknown[],
});
const ASSETS = [peerAsset(5, 'Lord Vane', TARGET), peerAsset(6, 'Dame Orr', PREPARER)];

function renderFor(
	seat: number,
	resolution: Record<string, unknown>,
	rollOutcome: 'make' | 'mar' | null = null,
	assets = ASSETS,
	/** Top-level resolution_data (make_mar_choices, choice_submitted, …) and the live-roll flag. */
	extra: {
		top?: Record<string, unknown>;
		rollActive?: boolean;
		plans?: unknown[];
		rankings?: unknown[];
		activeRoll?: unknown;
		copyOf?: number;
	} = {},
): string {
	const plan = {
		id: 9,
		plan_type: 'exchange_courtiers',
		status: 'resolving',
		preparer_id: PREPARER,
		target_player_id: TARGET,
		target_asset_id: 5,
		preparation_notes: 'x',
		resolution_data: JSON.stringify({ exchange_courtiers: resolution, ...extra.top }),
	};
	const ctx = {
		gameID: 1,
		currentRow: 5,
		endingMode: null,
		plans: [plan, ...(extra.plans ?? [])] as never,
		assets: assets as never,
		players: PLAYERS as never,
		rankings: (extra.rankings ?? []) as never,
		currentPlayerID: seat,
		focusPlayerID: null,
		isFocusPlayer: false,
		rollActive: extra.rollActive ?? false,
		rollOutcome,
		activeRoll: ('activeRoll' in extra
			? extra.activeRoll
			: rollOutcome
				? { id: 4, plan_id: 9, status: 'resolved', result: 1, difficulty: 2 }
				: null) as never,
		onRollCreated: () => {},
		onPlansChanged: () => {},
		onPlanPrepared: () => {},
		readOnly: false,
		prepDraft: null,
		emitPrepDraft: () => {},
	} as PlanContext;
	const drawn = copyContext(ctx, extra.copyOf ?? null);
	return render(ExchangeCourtiersPanel, {
		context: screenOf(drawn.currentPlayerID, drawn.copy),
		props: { ctx: drawn, plan: plan as never, mode: 'resolve' },
	}).body;
}

const text = (html: string) => htmlText(html, { tags: '', trim: false });

/** The preparer's screen as a watcher's copy draws it: each fact about them names them (design
 *  principle 10), and everything else is the same markup. Compare with `namesUnwrapped(copy)`. */
const named = (own: string) =>
	namesUnwrapped(own)
		.replaceAll('You beat the difficulty', 'ravi beat the difficulty')
		.replaceAll('transferred to you', 'transferred to ravi')
		.replaceAll('break one of your assets', "break one of ravi's assets")
		.replaceAll('sol takes your ', "sol takes ravi's ")
		// The target's own options, on their screen: what "you" take.
		.replaceAll('first, then you take it.', 'first, then sol takes it.')
		.replaceAll('You take the requested peer.', 'sol takes the requested peer.')
		.replace(/You have(?=\s+no\s+peers)/g, 'ravi has');

describe('before the offer', () => {
	it('says what the trade is for in the preparation line (the heading says who is proposing it)', () => {
		expect(text(renderFor(BYSTANDER, {}))).toMatch(/prepared Exchange Courtiers for sol's Lord Vane/);
	});
	it("is the preparer's own screen when they have no peers to trade, for a watcher", () => {
		const none = ASSETS.filter((a) => a.owner_id !== PREPARER);
		const own = renderFor(PREPARER, {}, null, none);
		expect(text(own)).toContain('You have no peers for sol to request in trade.');
		const copy = renderFor(BYSTANDER, {}, null, none, { copyOf: PREPARER });
		expect(text(namesUnwrapped(copy))).toMatch(/ravi has\s+no\s+peers\s+for sol to request in trade\./);
		expect(namesUnwrapped(copy)).toBe(named(own));
	});
	it('says it to the preparer too', () => {
		expect(text(renderFor(PREPARER, {}))).toMatch(/prepared Exchange Courtiers for sol's Lord Vane/);
	});
});

describe('after the offer', () => {
	const offered = { fair_trade_asset_id: 6 };
	it("has the preparer decide, and nothing is said about the target's ask a second time", () => {
		const t = text(renderFor(PREPARER, offered));
		expect(t).toContain('will hand over Lord Vane if you give them Dame Orr');
		expect(t).not.toContain('asked for Dame Orr');
	});
});

describe('after the roll', () => {
	const declined = { fair_trade_asset_id: 6, fair_trade_accepted: false };
	// The seats that do not choose get no line about who does: the heading says it. (The
	// old lines were "Waiting for ravi to say how the trade went" and "Waiting for sol to
	// choose how to respond".) They do see the picker, greyed out, in the third person:
	// see "what a watcher sees of the picks" below.
	it.each([
		['the target on a make', TARGET, 'make'],
		['the preparer on a mar', PREPARER, 'mar'],
		['a bystander on a mar', BYSTANDER, 'mar'],
		['a bystander on a make', BYSTANDER, 'make'],
	] as const)('says nothing to %s about who is choosing', (_, seat, outcome) => {
		const t = text(renderFor(seat, declined, outcome));
		expect(t).not.toContain('Waiting for');
		expect(t).not.toContain('You beat the difficulty');
		expect(t).not.toContain('choose how you respond');
	});
});

describe('between a decline and the roll arriving', () => {
	it('does not announce a make to a bystander', () => {
		const t = text(renderFor(BYSTANDER, { fair_trade_asset_id: 6, fair_trade_accepted: false }));
		expect(t).not.toContain('say how the trade went');
	});
});

describe('Riposte wording', () => {
	it('is written for the target who chooses it', () => {
		const riposte = MAR_OPTIONS.exchange_courtiers!.find((o) => o.key === 'riposte')!;
		expect(riposte.desc).not.toMatch(/you may break/i);
		expect(riposte.desc).toMatch(/they may break/i);
	});
});

// choicesDone reads the committed marker, not the picked options. Every route
// to a commit carries exactly one pick (the server validates that while a roll
// exists), so the marker only has to agree with the picks here; these pin what
// each seat sees on both sides of the commit, including the marker-only shape.
describe('commit marker', () => {
	const declined = { fair_trade_asset_id: 6, fair_trade_accepted: false };
	const PICKED = { top: { make_mar_choices: [{ option: 'legal', player_id: PREPARER }] } };
	const MARKED = { top: { choice_submitted: true } };

	describe('before the commit (the dice have landed, nothing chosen)', () => {
		it('make: the preparer gets the picker', () => {
			const t = text(renderFor(PREPARER, declined, 'make'));
			expect(t).toContain('You beat the difficulty');
			expect(t).not.toContain('Resolving…');
		});
		it('mar: the target gets the picker', () => {
			const t = text(renderFor(TARGET, declined, 'mar'));
			expect(t).toContain('choose how you respond');
			expect(t).not.toContain('Resolving…');
		});
		it('the roll still on screen: what is at stake, no picker, and no dice wait (the roll has its own heading)', () => {
			for (const seat of [PREPARER, TARGET, BYSTANDER]) {
				const t = text(renderFor(seat, declined, 'make', ASSETS, { rollActive: true }));
				expect(t).toContain('On a make:');
				expect(t).not.toContain('Dice roll in progress');
				expect(t).not.toContain('You beat the difficulty');
			}
		});
	});

	describe('after the commit', () => {
		it.each([
			['picks', PICKED],
			['the marker alone', MARKED],
		])('make, %s: no picker, no dice wait', (_, extra) => {
			for (const seat of [PREPARER, TARGET, BYSTANDER]) {
				const t = text(renderFor(seat, declined, 'make', ASSETS, { ...extra, rollActive: true }));
				expect(t).toContain('Resolving…');
				expect(t).not.toContain('You beat the difficulty');
				expect(t).not.toContain('Dice roll in progress');
			}
		});
		it('a legacy row with picks and no marker still counts as committed', () => {
			expect(text(renderFor(PREPARER, declined, 'make', ASSETS, PICKED))).toContain('Resolving…');
		});
		it('messy make: the target breaks, and the note says it is the last step', () => {
			const messy = { ...declined, messy_break_required: true };
			const t = text(renderFor(TARGET, messy, 'make', ASSETS, MARKED));
			expect(t).toContain('The exchange was messy');
			expect(t).toContain('Exchange Courtiers resolves when you submit');
			expect(text(renderFor(PREPARER, messy, 'make', ASSETS, MARKED))).not.toContain(
				'Waiting for sol to break a marginalia',
			);
		});
		it('riposte mar: the preparer breaks or surrenders, and the note says it is the last step', () => {
			const riposte = { ...declined, riposte_allowed: true };
			// Two notes on the requested peer, so a break can leave it standing.
			const withNotes = ASSETS.map((a) =>
				a.id === 6
					? {
							...a,
							marginalia: [1, 2].map((id) => ({ id, asset_id: 6, position: id, text: `n${id}`, is_torn: false })),
						}
					: a,
			);
			const t = text(renderFor(PREPARER, riposte, 'mar', withNotes, MARKED));
			expect(t).toContain('Break it first, or surrender it intact.');
			expect(t).toContain('Either choice is the last step');
			expect(text(renderFor(BYSTANDER, riposte, 'mar', withNotes, { ...MARKED, copyOf: PREPARER }))).toContain(
				'Break it first, or surrender it intact.',
			);
		});
	});
});

// On a riposte the preparer may break the requested peer first, but the server
// refuses to tear its last intact marginalia: the peer has to survive to be
// surrendered. So the picker offers a note to tear only when a second one remains,
// and otherwise says why the only way out is to surrender it intact.
describe('riposte: breaking the requested peer first', () => {
	const riposte = { fair_trade_asset_id: 6, fair_trade_accepted: false, riposte_allowed: true };
	const MARKED = { top: { choice_submitted: true } };
	const note = (id: number, torn = false) => ({ id, asset_id: 6, position: id, text: `note ${id}`, is_torn: torn });
	const orrWith = (notes: ReturnType<typeof note>[]) =>
		ASSETS.map((a) => (a.id === 6 ? { ...a, marginalia: notes } : a));

	it('offers the notes to tear while the peer would survive', () => {
		const t = text(renderFor(PREPARER, riposte, 'mar', orrWith([note(1), note(2)]), MARKED));
		expect(t).toContain('Marginalium to break');
		expect(t).toContain('Break, then surrender');
		expect(t).not.toContain('can only be surrendered intact');
		// The sentence after the peer's name keeps its space (a block body's leading
		// space is trimmed, which once glued the two together).
		expect(t).toContain('Dame Orr. Break it first');
	});

	it('does not offer its last intact note, and says why', () => {
		const t = text(renderFor(PREPARER, riposte, 'mar', orrWith([note(1), note(2, true)]), MARKED));
		expect(t).not.toContain('Marginalium to break');
		expect(t).not.toContain('Break, then surrender');
		expect(t).toContain('Surrender intact');
		expect(t).toContain('Dame Orr has one marginalia left');
		expect(t).toContain('can only be surrendered intact');
	});

	it('a peer with no notes at all can only be surrendered', () => {
		const t = text(renderFor(PREPARER, riposte, 'mar', orrWith([]), MARKED));
		expect(t).not.toContain('Break, then surrender');
		expect(t).toContain('Surrender intact');
		expect(t).toContain('Dame Orr has no marginalia to tear');
	});

	it("draws a watcher the preparer's own buttons: the copy is their screen, and the guard keeps them still", () => {
		const own = renderFor(PREPARER, riposte, 'mar', orrWith([note(1), note(2)]), MARKED);
		const copy = renderFor(BYSTANDER, riposte, 'mar', orrWith([note(1), note(2)]), { ...MARKED, copyOf: PREPARER });
		expect(namesUnwrapped(copy)).toBe(named(own));
		expect(text(copy)).toContain('Break, then surrender');
	});

	// A Make Demands perform-steps winner decides the preparer's steps in their place
	// (mel here), and is the only seat given the buttons.
	describe("for the Make Demands winner who decides in the preparer's place", () => {
		const winnerPlans = [
			{
				id: 12,
				plan_type: 'make_demands',
				status: 'resolved',
				result: 'make',
				preparer_id: BYSTANDER,
				targeted_plan_id: 9,
				resolution_data: JSON.stringify({
					make_demands: { draft_choices: [{ option: 'perform_steps', player_id: BYSTANDER }] },
				}),
			},
		];
		const asWinner = (notes: ReturnType<typeof note>[]) =>
			text(renderFor(BYSTANDER, riposte, 'mar', orrWith(notes), { ...MARKED, plans: winnerPlans }));

		it('may break it first while it has a second note', () => {
			const t = asWinner([note(1), note(2)]);
			expect(t).toContain("ravi's Dame Orr. Break it first, or surrender it intact.");
			expect(t).toContain('Break, then surrender');
			expect(t).toContain('Surrender intact');
		});

		it("can only surrender it when its last note would be torn, and is told so in the winner's words", () => {
			const t = asWinner([note(1)]);
			expect(t).toContain("ravi's Dame Orr.");
			expect(t).not.toContain('Break it first');
			expect(t).toContain('Dame Orr has one marginalia left');
			expect(t).not.toContain('Break, then surrender');
			expect(t).toContain('Surrender intact');
		});

		it('is not handed to the preparer, who is locked out', () => {
			const t = text(
				renderFor(PREPARER, riposte, 'mar', orrWith([note(1), note(2)]), { ...MARKED, plans: winnerPlans }),
			);
			expect(t).not.toContain('Surrender intact');
		});
	});
});

// ── The difficulty before the dice, and the watcher's view of the picks ───────────────
//
// A seat that was not choosing used to get a line ("Waiting for sol to propose a fair
// trade") or, once the dice landed, nothing at all; and nobody saw how hard the roll
// was before the dice panel. The difficulty is the shared meter for everyone until the
// dice land, and each pick is shown to everyone else as the same picker, greyed out and
// inert, worded in the third person.

describe('the difficulty, before the dice', () => {
	const rankings = [{ id: 1, game_id: 1, category: 'power', player_id: TARGET, rank: 2 }];

	it("is the TARGET's power, filled from the hard end, for every seat, before the offer and while the roll is out", () => {
		for (const seat of [PREPARER, TARGET, BYSTANDER]) {
			const piece = {
				value: 4,
				base: 4,
				from: 'hard',
				track: 'power',
				rank: 2,
				stop: 4,
				rankPlayer: TARGET,
				pushes: [],
			};
			expect(pieceIn(renderFor(seat, {}, null, ASSETS, { rankings }))).toMatchObject(piece);
			expect(
				pieceIn(
					renderFor(seat, { fair_trade_asset_id: 6, fair_trade_accepted: false }, null, ASSETS, {
						rankings,
						rollActive: true,
					}),
				),
			).toMatchObject(piece);
		}
	});

	it('is gone once the dice have landed', () => {
		for (const o of ['make', 'mar'] as const) {
			expect(
				pieceIn(renderFor(BYSTANDER, { fair_trade_asset_id: 6, fair_trade_accepted: false }, o, ASSETS, { rankings })),
			).toBeNull();
		}
	});

	it("does not come back when another plan's roll opens after this plan's choice is committed", () => {
		// `rollOutcome` follows whichever roll is on the table, so it is null again for the new one.
		const other = { id: 8, plan_id: 77, outcome: null, difficulty: 2, adjusted_difficulty: null };
		const html = renderFor(BYSTANDER, { fair_trade_asset_id: 6, fair_trade_accepted: false }, null, ASSETS, {
			rankings,
			top: { choice_submitted: true },
			activeRoll: other,
		});
		expect(pieceIn(html)).toBeNull();
		expect(text(html)).not.toContain('What can happen');
	});
});

// ── A watcher's copy is the chooser's own screen ──────────────────────────────────────
//
// Round 16: the panel is drawn as the first player the game waits on. The test is literal:
// the copy beside that player's own screen is the same markup, so it carries the actor's
// sentence AND the picker (Fair Trade's copy used to drop the sentence, and Main's showed the
// picker without it). Only a fact about the actor differs: it names them where their own screen
// says "you". What a watcher may not see is whatever the server masked from their payload;
// nothing in this plan is hidden.

describe("the fair trade: a watcher's copy", () => {
	const offered = { fair_trade_asset_id: 6 };

	it("is the target's own screen while the target names a peer: sentence, picker and button", () => {
		const own = renderFor(TARGET, {});
		for (const viewer of [PREPARER, BYSTANDER])
			expect(renderFor(viewer, {}, null, ASSETS, { copyOf: TARGET })).toBe(own);
		const t = text(own);
		expect(t).toContain('ravi wants Lord Vane. You may name one of their peers to receive in exchange');
		expect(t).toContain('Peer to receive in trade');
		expect(t).toContain('Dame Orr');
		expect(t).toContain('Propose trade');
		// Only the preparer's peers can be named: the target's own is the one being asked for.
		expect(own.match(/<div class="card /g)).toHaveLength(1);
	});

	it("is the preparer's own screen once the offer is in: both buttons, and what each does", () => {
		const own = renderFor(PREPARER, offered);
		for (const viewer of [TARGET, BYSTANDER])
			expect(renderFor(viewer, offered, null, ASSETS, { copyOf: PREPARER })).toBe(own);
		expect(own).toMatch(/<button[^>]*>\s*Accept — exchange without rolling/);
		expect(own).toMatch(/<button[^>]*>\s*Decline — proceed to dice roll/);
		expect(text(own)).toContain(
			'Accepting ends the plan with no roll: the peers swap and Exchange Courtiers resolves.',
		);
	});

	it('has no line that is only for a watcher', () => {
		for (const [res, copyOf] of [
			[{}, TARGET],
			[offered, PREPARER],
		] as const) {
			const t = text(renderFor(BYSTANDER, res, null, ASSETS, { copyOf }));
			for (const gone of ['If ravi accepts', 'If ravi declines', 'sol asked for', 'has no peers to trade for']) {
				expect(t).not.toContain(gone);
			}
		}
	});

	// A Make Demands winner holding keep-assets takes the targeted peer in the preparer's place
	// (only the incoming side of an exchange redirects), so "the peers swap" would be wrong: the
	// offered peer still goes to the target, the targeted one to the winner.
	describe('when a keep-assets winner takes the targeted peer', () => {
		const keeper = (winner: number) => [
			{
				id: 12,
				plan_type: 'make_demands',
				status: 'resolved',
				result: 'make',
				preparer_id: BYSTANDER,
				targeted_plan_id: 9,
				resolution_data: JSON.stringify({
					make_demands: { draft_choices: [{ option: 'keep_assets', player_id: winner }] },
				}),
			},
		];
		const SAYS = 'Lord Vane goes to mel and Dame Orr goes to sol, and Exchange Courtiers resolves';

		it('tells the preparer who gets which peer, not that they swap', () => {
			const t = text(renderFor(PREPARER, offered, null, ASSETS, { plans: keeper(BYSTANDER) }));
			expect(t).toContain(`Accepting ends the plan with no roll: ${SAYS}. Declining goes on to the dice.`);
			expect(t).not.toContain('the peers swap');
		});

		it("says the same in a watcher's copy of it", () => {
			const own = renderFor(PREPARER, offered, null, ASSETS, { plans: keeper(BYSTANDER) });
			expect(renderFor(TARGET, offered, null, ASSETS, { plans: keeper(BYSTANDER), copyOf: PREPARER })).toBe(own);
		});

		it('still says the peers swap when the preparer holds keep-assets themself', () => {
			const t = text(renderFor(PREPARER, offered, null, ASSETS, { plans: keeper(PREPARER) }));
			expect(t).toContain('Accepting ends the plan with no roll: the peers swap and Exchange Courtiers resolves.');
		});
	});
});

describe('the difficulty, before the dice', () => {
	const rankings = [{ id: 1, game_id: 1, category: 'power', player_id: TARGET, rank: 2 }];

	it("is the TARGET's power, filled from the hard end, for every seat, before the offer and while the roll is out", () => {
		for (const seat of [PREPARER, TARGET, BYSTANDER]) {
			const piece = {
				value: 4,
				base: 4,
				from: 'hard',
				track: 'power',
				rank: 2,
				stop: 4,
				rankPlayer: TARGET,
				pushes: [],
			};
			expect(pieceIn(renderFor(seat, {}, null, ASSETS, { rankings }))).toMatchObject(piece);
			expect(
				pieceIn(
					renderFor(seat, { fair_trade_asset_id: 6, fair_trade_accepted: false }, null, ASSETS, {
						rankings,
						rollActive: true,
					}),
				),
			).toMatchObject(piece);
		}
	});

	it('is gone once the dice have landed', () => {
		for (const o of ['make', 'mar'] as const) {
			expect(
				pieceIn(renderFor(BYSTANDER, { fair_trade_asset_id: 6, fair_trade_accepted: false }, o, ASSETS, { rankings })),
			).toBeNull();
		}
	});

	it("does not come back when another plan's roll opens after this plan's choice is committed", () => {
		// `rollOutcome` follows whichever roll is on the table, so it is null again for the new one.
		const other = { id: 8, plan_id: 77, outcome: null, difficulty: 2, adjusted_difficulty: null };
		const html = renderFor(BYSTANDER, { fair_trade_asset_id: 6, fair_trade_accepted: false }, null, ASSETS, {
			rankings,
			top: { choice_submitted: true },
			activeRoll: other,
		});
		expect(pieceIn(html)).toBeNull();
		expect(text(html)).not.toContain('What can happen');
	});
});

describe("the picks after the roll: a watcher's copy", () => {
	const declined = { fair_trade_asset_id: 6, fair_trade_accepted: false };
	const note = (id: number, assetID: number, torn = false) => ({
		id,
		asset_id: assetID,
		position: id,
		text: `note ${id}`,
		is_torn: torn,
	});
	const withNotes = (assetID: number, notes: ReturnType<typeof note>[]) =>
		ASSETS.map((a) => (a.id === assetID ? { ...a, marginalia: notes } : a));
	const MARKED = { top: { choice_submitted: true } };

	describe('the make: how the trade went (the preparer chooses)', () => {
		it("is the preparer's own screen: sentence, the three options, and the button", () => {
			const own = renderFor(PREPARER, declined, 'make');
			for (const viewer of [TARGET, BYSTANDER])
				expect(namesUnwrapped(renderFor(viewer, declined, 'make', ASSETS, { copyOf: PREPARER }))).toBe(named(own));
			const t = text(own);
			expect(t).toContain('You beat the difficulty');
			for (const w of ['Messy', 'Legal', 'Conspiracy']) expect(t).toContain(w);
			expect(t).toContain('Apply choices');
			expect(t).toContain('The target will break one of your assets');
		});
	});

	describe('who the targeted peer goes to', () => {
		// Make Demands' keep-assets winner takes the incoming side of an exchange instead of the preparer.
		const keeper = (winner: number) => [
			{
				id: 12,
				plan_type: 'make_demands',
				status: 'resolved',
				result: 'make',
				preparer_id: BYSTANDER,
				targeted_plan_id: 9,
				resolution_data: JSON.stringify({
					make_demands: { draft_choices: [{ option: 'keep_assets', player_id: winner }] },
				}),
			},
		];

		it('is the preparer when nobody holds keep-assets', () => {
			expect(text(renderFor(PREPARER, declined, 'make'))).toContain('transferred to you');
		});

		it("is the keep-assets winner, in the chooser's line", () => {
			const actor = text(renderFor(PREPARER, declined, 'make', ASSETS, { plans: keeper(BYSTANDER) }));
			expect(actor).toContain('transferred to mel');
			expect(actor).not.toContain('transferred to you');
		});

		it('reads "you" for the winner themself, whose screen it is', () => {
			expect(text(renderFor(BYSTANDER, declined, 'make', ASSETS, { plans: keeper(BYSTANDER) }))).toContain(
				'transferred to you',
			);
		});
	});

	describe('the mar: how to respond (the target chooses)', () => {
		it("is the target's own screen: sentence, the three options with the tiers out of reach, and the button", () => {
			const own = renderFor(TARGET, declined, 'mar');
			for (const viewer of [PREPARER, BYSTANDER])
				expect(namesUnwrapped(renderFor(viewer, declined, 'mar', ASSETS, { copyOf: TARGET }))).toBe(named(own));
			const t = text(own);
			expect(t).toContain("ravi's plan was marred by 1 — choose how you respond.");
			expect(t).toContain('They may break the requested peer first, then you take it.');
			expect(t).toContain('You take the requested peer.');
			const copy = text(namesUnwrapped(renderFor(BYSTANDER, declined, 'mar', ASSETS, { copyOf: TARGET })));
			expect(copy).toContain('They may break the requested peer first, then sol takes it.');
			expect(copy).toContain('sol takes the requested peer.');
			for (const w of ['A Fair Trade', 'Riposte', 'Forfeit']) expect(t).toContain(w);
			// result 1 against difficulty 2: a margin of 1, so tiers 2 and 3 are out of reach.
			expect(t).toContain('needs −2');
			expect(t).toContain('needs −3');
			expect(own).toContain('Apply choices');
		});
	});

	describe('the messy break (the target breaks)', () => {
		const messy = { ...declined, messy_break_required: true, messy_break_done: false };
		const assets = withNotes(6, [note(1, 6), note(2, 6)]);

		it("is the target's own screen: sentence, the preparer's marginalia and the button", () => {
			const own = renderFor(TARGET, messy, 'make', assets, MARKED);
			for (const viewer of [PREPARER, BYSTANDER])
				expect(renderFor(viewer, messy, 'make', assets, { ...MARKED, copyOf: TARGET })).toBe(own);
			const t = text(own);
			expect(t).toContain('The exchange was messy. You may break one of ravi');
			expect(t).toContain('Marginalium to break');
			expect(t).toContain('Break marginalia');
		});
	});

	describe('the riposte (the preparer surrenders the peer)', () => {
		const riposte = { ...declined, riposte_allowed: true };
		const assets = withNotes(6, [note(1, 6), note(2, 6)]);

		it("is the preparer's own screen: sentence, the notes that could be torn and both buttons", () => {
			const own = renderFor(PREPARER, riposte, 'mar', assets, MARKED);
			for (const viewer of [TARGET, BYSTANDER]) {
				const copy = renderFor(viewer, riposte, 'mar', assets, { ...MARKED, copyOf: PREPARER });
				expect(namesUnwrapped(copy)).toBe(named(own));
				// Two names in one sentence, neither of them "you".
				expect(text(copy)).toContain("Riposte: sol takes ravi's Dame Orr.");
			}
			const t = text(own);
			expect(t).toContain('Riposte: sol takes your Dame Orr.');
			expect(t).toContain('Marginalium to break');
			expect(t).toContain('Break, then surrender');
			expect(t).toContain('Surrender intact');
		});
	});

	it("draws no line that is only a watcher's", () => {
		for (const [res, outcome, extra, copyOf] of [
			[declined, 'make', {}, PREPARER],
			[declined, 'mar', {}, TARGET],
			[{ ...declined, messy_break_required: true }, 'make', MARKED, TARGET],
			[{ ...declined, riposte_allowed: true }, 'mar', MARKED, PREPARER],
		] as const) {
			const t = text(renderFor(BYSTANDER, res, outcome, ASSETS, { ...extra, copyOf }));
			// "ravi beat the difficulty" and "transferred to ravi" are the preparer's own facts, named
			// in a copy (design principle 10), so they are not watcher-only lines.
			for (const gone of ['The riposte is over', 'chooses how to respond']) {
				expect(t).not.toContain(gone);
			}
		}
	});
});
