import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import { pieceIn } from './pieceTestKit';
import { screenOf } from './standInFixture';
import { namesUnwrapped } from '#lib/testing/html.js';
import MakeIntroductionsPanel from './MakeIntroductionsPanel.svelte';
import { introductionsScene } from './introductions/shared';
import type { PlanContext } from './types';
import { copyContext } from '#lib/plans/copyContext.js';

// A Make Demands perform_steps win hands the whole resolution to the winner and
// locks the preparer out (the server 403s them). The arrival form must follow
// the winner, or a winner-driven plan shows no way forward.
//
// A seat that is not acting gets no form and no line about who is: the open step's
// heading names who the table waits on and the step ("Waiting on sol", "Describe
// each arrival", from plans/stepLabels). The lines this panel used to print for it
// ("sol is welcoming the new peers…", "ravi is naming the new peers…", "… is
// resolving the marred introductions…") must stay gone.

const PREPARER = 1;
const WINNER = 2;

type Branch = {
	rollOutcome: 'make' | 'mar' | null;
	mi: Record<string, unknown>;
	choices?: unknown[];
	/** Top-level resolution_data markers (choice_auto_applied, …). */
	marker?: Record<string, unknown>;
	rollActive?: boolean;
	/** Skip the Make Demands stand-in, so the preparer is the actor. */
	noWinner?: boolean;
};

const MAKE: Branch = {
	rollOutcome: 'make',
	mi: { peer_count: 1, make_pending: true, drafts: [{ id: 'd1', name: 'Lady Vane' }] },
	choices: [{ option: 'peers_arrive', player_id: PREPARER }],
	marker: { choice_auto_applied: true },
};
const NAMING: Branch = { rollOutcome: null, mi: { peer_count: 1 } };
const MAR: Branch = {
	rollOutcome: 'mar',
	mi: { peer_count: 1, mar_pending: true, drafts: [{ id: 'd1', name: 'Lady Vane' }] },
	// The mar commits with no picks: make_mar_choices stays empty and the
	// auto-apply marker is the only record that the outcome was applied.
	marker: { choice_auto_applied: true },
};

/** `copyOf`: the first player the game waits on, when the viewer is not one of them (a copy of their screen). */
function renderFor(currentPlayerID: number, branch: Branch = MAKE, copyOf?: number): string {
	const target = {
		id: 9,
		plan_type: 'make_introductions',
		status: 'resolving',
		preparer_id: PREPARER,
		preparation_notes: 'x',
		resolution_data: JSON.stringify({
			make_introductions: branch.mi,
			make_mar_choices: branch.choices ?? [],
			...branch.marker,
		}),
	};
	const demand = {
		id: 12,
		plan_type: 'make_demands',
		status: 'resolved',
		result: 'make',
		preparer_id: WINNER,
		targeted_plan_id: 9,
		resolution_data: JSON.stringify({
			make_demands: { draft_choices: [{ option: 'perform_steps', player_id: WINNER }] },
		}),
	};
	const ctx = {
		gameID: 1,
		currentRow: 5,
		endingMode: null,
		plans: (branch.noWinner ? [target] : [target, demand]) as never,
		assets: [],
		players: [
			{ id: PREPARER, display_name: 'ravi' },
			{ id: WINNER, display_name: 'sol' },
		] as never,
		rankings: [],
		currentPlayerID,
		focusPlayerID: null,
		isFocusPlayer: false,
		rollActive: branch.rollActive ?? false,
		rollOutcome: branch.rollOutcome,
		activeRoll: null,
		onRollCreated: () => {},
		onPlansChanged: () => {},
		onPlanPrepared: () => {},
		readOnly: false,
		prepDraft: null,
		emitPrepDraft: () => {},
	} as PlanContext;
	const drawn = copyContext(ctx, copyOf ?? null);
	return render(MakeIntroductionsPanel, {
		context: screenOf(drawn.currentPlayerID, drawn.copy),
		props: { ctx: drawn, plan: target as never, mode: 'resolve' },
	}).body;
}

describe('MakeIntroductionsPanel with a perform_steps winner', () => {
	it('gives the arrival form to the winner', () => {
		expect(renderFor(WINNER)).toContain('They arrive');
	});

	it('shows the preparer no form, and no line about the winner', () => {
		const body = renderFor(PREPARER);
		expect(body).not.toContain('They arrive');
		expect(body).not.toContain('welcoming the new peers');
	});
});

describe('MakeIntroductionsPanel pre-roll naming with a perform_steps winner', () => {
	it('keeps the naming form with the preparer', () => {
		expect(renderFor(PREPARER, NAMING)).toContain('Name peers &amp; roll');
	});

	// The names and the roll are one move, so only the roll ends the naming.
	it('keeps the form while there is no roll, whatever names the plan carries', () => {
		const named = { ...NAMING, mi: { peer_count: 1, drafts: [{ id: 'd1', name: 'Lady Vane' }] } };
		expect(renderFor(PREPARER, named)).toContain('Name peers &amp; roll');
	});

	it('has no form on a plan past its roll, when the roll is not on the page', () => {
		const past = { ...MAKE, rollOutcome: null, noWinner: true };
		expect(renderFor(PREPARER, past)).not.toContain('Name peers');
	});

	it('shows the winner no form, and no line about the preparer', () => {
		const body = renderFor(WINNER, NAMING);
		expect(body).not.toContain('Name peers');
		expect(body).not.toContain('naming the new peers');
	});
});

describe('MakeIntroductionsPanel mar fates with a perform_steps winner', () => {
	it('gives the resolve form to the winner', () => {
		expect(renderFor(WINNER, MAR)).toContain('Resolve peer');
	});

	it("shows the locked-out preparer the winner's own screen as a copy, and no line about the winner", () => {
		const body = renderFor(PREPARER, MAR, WINNER);
		expect(body).toBe(renderFor(WINNER, MAR));
		expect(body).toContain('Resolve peer');
		expect(body).not.toContain('resolving the marred introductions');
	});
});

// choicesDone reads the committed marker (not the picked options): the mar
// commits with no picks, so these pin what each viewer sees on both sides of
// the commit, and that the mar needs no `mar_pending` crutch to look committed.
describe('MakeIntroductionsPanel commit marker', () => {
	const DRAFTS = [
		{ id: 'd1', name: 'Lady Vane' },
		{ id: 'd2', name: 'Sir Pell' },
	];
	const MAR_PENDING = { peer_count: 2, mar_pending: true, drafts: DRAFTS };
	const marAs = (id: number, extra: Partial<Branch> & { copyOf?: number } = {}) => {
		const { copyOf, ...branch } = extra;
		return renderFor(id, { ...MAR, mi: MAR_PENDING, noWinner: true, ...branch }, copyOf);
	};

	describe('committed (the dice have landed and the server applied the outcome)', () => {
		it('mar, actor: the fate form, no dice wait or difficulty preview', () => {
			const body = marAs(PREPARER);
			expect(body).toContain('Resolve peer');
			expect(body).not.toContain('Dice roll in progress');
			expect(body).not.toContain('class="piece');
			expect(body).not.toContain('What can happen');
		});

		it('mar, actor, roll still on screen: still the fate form, not the dice wait', () => {
			const body = marAs(PREPARER, { rollActive: true });
			expect(body).toContain('Resolve peer');
			expect(body).not.toContain('Dice roll in progress');
		});

		it("mar, bystander: the actor's own screen as a copy, no line about the actor, no dice wait", () => {
			const body = marAs(WINNER, { copyOf: PREPARER } as Partial<Branch>);
			expect(body).not.toContain('resolving the marred introductions');
			expect(body).toContain('Resolve peer');
			expect(body).not.toContain('Dice roll in progress');
		});

		it('mar, the author of a peer, once every fate is settled: the marginalia form', () => {
			const body = marAs(WINNER, {
				mi: {
					...MAR_PENDING,
					mar_outcomes: [
						{ draft_id: 'd1', outcome: 'other_retinue', author_player_id: WINNER, done: false },
						{ draft_id: 'd2', outcome: 'delayed', done: true },
					],
				},
			});
			expect(body).toContain('Write marginalia');
			expect(textOf(body)).toContain('joining your retinue');
		});

		it('mar, the author of a peer, while a fate is still to settle: no form (the fates come first)', () => {
			const body = marAs(WINNER, {
				mi: {
					...MAR_PENDING,
					mar_outcomes: [{ draft_id: 'd1', outcome: 'other_retinue', author_player_id: WINNER, done: false }],
				},
			});
			expect(body).not.toContain('Write marginalia');
			expect(textOf(body)).not.toContain('joining your retinue');
			expect(body).not.toContain('Resolve peer');
		});

		it('make, actor: the arrival form, no dice wait', () => {
			const body = renderFor(PREPARER, { ...MAKE, noWinner: true, rollActive: true });
			expect(body).toContain('They arrive');
			expect(body).not.toContain('Dice roll in progress');
		});

		it("make, bystander: the actor's own arrival form as a copy, and no line about the actor", () => {
			const body = renderFor(WINNER, { ...MAKE, noWinner: true }, PREPARER);
			expect(body).not.toContain('welcoming the new peers');
			expect(body).toBe(renderFor(PREPARER, { ...MAKE, noWinner: true }));
			expect(body).toContain('They arrive');
		});
	});

	describe('not committed (dice rolling or just landed, nothing applied yet)', () => {
		const DICE = { choices: [], marker: {} };

		it('mar landing, roll on screen: no fate form, and no dice wait (the roll has its own heading)', () => {
			for (const id of [PREPARER, WINNER]) {
				const body = renderFor(id, {
					...MAR,
					...DICE,
					mi: { peer_count: 2, drafts: DRAFTS },
					rollActive: true,
					noWinner: true,
				});
				expect(body).not.toContain('Dice roll in progress');
				expect(body).not.toContain('Resolve peer');
			}
		});

		it('make landing, roll on screen: no arrival form, and no dice wait', () => {
			const body = renderFor(PREPARER, {
				...MAKE,
				...DICE,
				mi: { peer_count: 1, drafts: [DRAFTS[0]] },
				rollActive: true,
				noWinner: true,
			});
			expect(body).not.toContain('Dice roll in progress');
			expect(body).not.toContain('They arrive');
		});

		it('mar outcome known, roll gone, nothing applied: no form, no line about the actor', () => {
			const body = renderFor(WINNER, { ...MAR, ...DICE, mi: { peer_count: 2, drafts: DRAFTS }, noWinner: true });
			expect(body).not.toContain('resolving the marred introductions');
			expect(body).not.toContain('Resolve peer');
			expect(body).not.toContain('Dice roll in progress');
		});

		it('before the roll: the difficulty and what the roll can bring', () => {
			const body = renderFor(PREPARER, {
				rollOutcome: null,
				mi: { peer_count: 2, drafts: DRAFTS },
				noWinner: true,
			});
			expect(pieceIn(body)?.pushes).toEqual(['peers:2']);
			expect(body).toContain('What can happen');
		});
	});

	it('a legacy-shaped plan with picks but no marker still counts as committed', () => {
		const body = renderFor(PREPARER, { ...MAKE, marker: {}, noWinner: true, rollActive: true });
		expect(body).toContain('They arrive');
	});
});

// The error line is drawn only while this is what it was when the move was sent
// (#lib/plans/stepError): it must hold through a reread that changes nothing.
describe('the step the error line speaks of', () => {
	const drafts = [
		{ id: 'd1', name: 'Lady Vane' },
		{ id: 'd2', name: 'Sir Pell' },
	];
	const openStep = (mi: Record<string, unknown>, viewer = PREPARER) =>
		introductionsScene(
			{ currentPlayerID: viewer, plans: [], rollActive: false, rollOutcome: null } as unknown as PlanContext,
			{ id: 9, preparer_id: PREPARER, resolution_data: JSON.stringify({ make_introductions: mi }) } as never,
		).openStep;

	it('is the newcomer arriving, and moves on once they have', () => {
		const owed = { peer_count: 2, make_pending: true, drafts };
		expect(openStep(owed)).toBe('d1');
		expect(openStep({ ...owed, arrivals: [{ draft_id: 'd1', asset_id: 5 }] })).toBe('d2');
	});

	it('in a mar is the peer whose fate is open, then every one the viewer still describes', () => {
		const mar = { peer_count: 2, mar_pending: true, drafts };
		const first = { draft_id: 'd1', outcome: 'other_retinue', author_player_id: WINNER, done: false };
		expect(openStep(mar)).toBe('d1');
		expect(openStep({ ...mar, mar_outcomes: [first] })).toBe('d2');
		const second = { draft_id: 'd2', outcome: 'broken_arrival', author_player_id: WINNER, done: false };
		expect(openStep({ ...mar, mar_outcomes: [first, second] }, WINNER)).toBe('d1 d2');
		expect(openStep({ ...mar, mar_outcomes: [first, { ...second, done: true }] }, WINNER)).toBe('d1');
	});
});

// ── The difficulty before the dice, and the watcher's view of the mar's fates ─────────
//
// The meter was already here; it is the shared one now (the same words), and what a
// player who is not settling a newcomer saw of the mar's fates was nothing at all. They
// now see the four fates, greyed out and inert, with the ones already handed out struck
// through, as the actor does. (The naming, the arrivals and the marginalia are text the
// player writes, not a pick: they are not mirrored, and nothing is streamed.)

const textOf = (html: string) =>
	html
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/<[^>]+>/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();

describe('Make Introductions: the difficulty piece', () => {
	it('has no rank line: the base 2 is ringed and each peer is a push, for the preparer and for everyone else', () => {
		for (const seat of [PREPARER, WINNER]) {
			const piece = pieceIn(renderFor(seat, { rollOutcome: null, mi: { peer_count: 2 }, noWinner: true }));
			expect(piece).toMatchObject({ value: 4, base: 2, pushes: ['peers:2'] });
			expect(piece?.from, 'no rank sets it').toBeUndefined();
			expect(piece?.rank).toBeUndefined();
		}
	});

	it('is gone once the dice have landed', () => {
		expect(pieceIn(renderFor(WINNER, MAR))).toBeNull();
		expect(pieceIn(renderFor(WINNER, MAKE))).toBeNull();
	});
});

describe("Make Introductions: a watcher's copy of the mar fates", () => {
	const TWO: Branch = {
		rollOutcome: 'mar',
		mi: {
			peer_count: 2,
			mar_pending: true,
			drafts: [
				{ id: 'd1', name: 'Lady Vane' },
				{ id: 'd2', name: 'Ser Oak' },
			],
			mar_outcomes: [{ draft_id: 'd1', outcome: 'delayed', done: true }],
		},
		marker: { choice_auto_applied: true },
		noWinner: true,
	};

	// Round 16: the screen of the player settling the newcomers, not a greyed list of its own.
	it("is the settler's own screen, markup for markup", () => {
		const own = renderFor(PREPARER, TWO);
		expect(renderFor(WINNER, TWO, PREPARER)).toBe(own);
		const t = textOf(own);
		for (const w of ['Another retinue', 'Not who you thought', 'Delayed', 'Broken journey']) expect(t).toContain(w);
		expect(t).toContain('Ser Oak');
		expect(t).toContain('1 remaining');
		expect(own).toContain('Resolve peer');
		// The fate already given is greyed and names the peer it went to, with no strike-through.
		expect(own).toMatch(/aria-disabled="true"[^>]*>(?:<!--[^>]*-->)*Delayed · Lady Vane/);
		expect(own).not.toContain('line-through');
	});

	it('draws no fates board of its own: nothing is picked, and a viewer who is not settling gets the form', () => {
		const copy = renderFor(WINNER, TWO, PREPARER);
		expect(copy).toContain('Resolve peer');
	});

	it("keeps the settler's words: the copy is the form, not a neutral list", () => {
		const t = textOf(renderFor(WINNER, TWO, PREPARER));
		expect(t).toContain('Resolve Ser Oak (1 remaining):');
	});

	it('is gone once every newcomer has a fate', () => {
		const done: Branch = {
			...TWO,
			mi: {
				...TWO.mi,
				mar_outcomes: [
					{ draft_id: 'd1', outcome: 'delayed', done: true },
					{ draft_id: 'd2', outcome: 'broken_journey', done: true },
				],
			},
		};
		expect(renderFor(WINNER, done, PREPARER)).not.toContain('Resolve peer');
	});
});

// ── The mar in order: the fates, then the writing (owner, 2026-12-02) ───────────────────
//
// One step is open at a time, so a seat sees one ask: the fate form while a fate is
// unsettled, the marginalia form once every fate is, and no summary of the fates in
// between (each is logged as it's settled).
describe('Make Introductions: the mar in order', () => {
	const FATE = (draft: string, outcome: string, over: Record<string, unknown> = {}) => ({
		draft_id: draft,
		outcome,
		done: outcome === 'delayed' || outcome === 'broken_journey',
		...over,
	});
	const DRAFTS = [
		{ id: 'd1', name: 'Lady Vane' },
		{ id: 'd2', name: 'Ser Oak' },
		{ id: 'd3', name: 'Dame Orr' },
	];
	const mar = (outcomes: unknown[]): Branch => ({
		rollOutcome: 'mar',
		noWinner: true,
		marker: { choice_auto_applied: true },
		mi: { peer_count: 3, mar_pending: true, drafts: DRAFTS, mar_outcomes: outcomes },
	});
	const AUTHOR = WINNER;

	// During the fates: two assigned, one unsettled.
	const fatesStep = mar([
		FATE('d1', 'other_retinue', { author_player_id: AUTHOR, done: false }),
		FATE('d2', 'delayed'),
	]);
	// During the writing: every fate settled, a recipient still to write.
	const writingStep = mar([
		FATE('d1', 'other_retinue', { author_player_id: AUTHOR, done: false }),
		FATE('d2', 'delayed'),
		FATE('d3', 'broken_journey'),
	]);

	it('the fates step: the settler has the fate form, and no recap of the fates already given', () => {
		const t = textOf(renderFor(PREPARER, fatesStep));
		expect(t).toContain('Resolve Dame Orr (1 remaining):');
		// Lady Vane is named once, in the greyed fate chip that says where her fate went, and
		// nowhere else: no list of the fates given.
		expect(t.match(/Lady Vane/g)).toHaveLength(1);
		expect(t).toContain('Another retinue · Lady Vane');
		expect(t).not.toContain('awaiting marginalia');
		expect(renderFor(PREPARER, fatesStep)).not.toContain('choices-applied');
	});

	it('the fates step: the assigned recipient has no writing form of their own yet', () => {
		const own = renderFor(AUTHOR, fatesStep);
		expect(own).not.toContain('Write marginalia');
		expect(own).not.toContain('Resolve peer');
	});

	it("the fates step: a watcher's copy is the settler's screen, markup for markup", () => {
		expect(renderFor(AUTHOR, fatesStep, PREPARER)).toBe(renderFor(PREPARER, fatesStep));
	});

	it('the writing step: the recipient has the marginalia form, the settler has none', () => {
		expect(renderFor(AUTHOR, writingStep)).toContain('Write marginalia');
		const settler = renderFor(PREPARER, writingStep);
		expect(settler).not.toContain('Resolve peer');
		expect(settler).not.toContain('Write marginalia');
		// The line that spoke for the settler once the last fate was in is gone with it.
		expect(textOf(settler)).not.toContain('Every newcomer is settled');
	});

	it("the writing step: a watcher's copy is the first writer's screen, naming them for whose retinue", () => {
		const own = namesUnwrapped(renderFor(AUTHOR, writingStep));
		expect(textOf(own)).toContain('is joining your retinue.');
		expect(namesUnwrapped(renderFor(PREPARER, writingStep, AUTHOR))).toBe(
			own.replace('is joining your retinue', "is joining sol's retinue").replace(/You are(?=\s+the\s+last)/, 'sol is'),
		);
	});

	it('the writing step: the author of a "not who you thought" newcomer is asked who they really are', () => {
		const body = renderFor(
			AUTHOR,
			mar([
				FATE('d1', 'broken_arrival', { author_player_id: AUTHOR, done: false }),
				FATE('d2', 'delayed'),
				FATE('d3', 'broken_journey'),
			]),
		);
		expect(textOf(body)).toContain('Write the marginalia that says who they really are.');
	});
});

// ── Writing a newcomer: the shared creation form, not a bare text box (owner, 2026-12-02) ──
//
// The newcomer's name is already decided (the pre-roll's draft), so each writing screen
// draws AssetCreationForm with that name fixed, as the arrival does; the marginalia field is
// the form's own, with its default placeholder. A bare `form-textarea` is the old look.
describe('Make Introductions: writing a newcomer with the creation form', () => {
	const FATE = (draft: string, outcome: string, over: Record<string, unknown> = {}) => ({
		draft_id: draft,
		outcome,
		done: outcome === 'delayed' || outcome === 'broken_journey',
		...over,
	});
	const DRAFTS = [
		{ id: 'd1', name: 'Lady Vane' },
		{ id: 'd2', name: 'Ser Oak' },
		{ id: 'd3', name: 'Dame Orr' },
		{ id: 'd4', name: 'Sir Pell' },
	];
	const mar = (outcomes: unknown[]): Branch => ({
		rollOutcome: 'mar',
		noWinner: true,
		marker: { choice_auto_applied: true },
		mi: { peer_count: 4, mar_pending: true, drafts: DRAFTS, mar_outcomes: outcomes },
	});
	const AUTHOR = WINNER;
	const ACF_NAME = /<p class="acf-fixed-name[^"]*">Lady Vane<\/p>/;

	it('the recipient of an "another retinue" newcomer writes them through the form, name fixed', () => {
		const body = renderFor(
			AUTHOR,
			mar([
				FATE('d1', 'other_retinue', { author_player_id: AUTHOR, done: false }),
				FATE('d2', 'delayed'),
				FATE('d3', 'delayed'),
				FATE('d4', 'broken_journey'),
			]),
		);
		expect(body).toContain('Write marginalia');
		expect(body).toContain('New peer');
		expect(body).toMatch(ACF_NAME);
		expect(body).not.toContain('Who has arrived at court?');
		expect(body).not.toContain('form-textarea');
	});

	it('the author of a "not who you thought" newcomer writes them through the form, name fixed', () => {
		const body = renderFor(
			AUTHOR,
			mar([
				FATE('d1', 'broken_arrival', { author_player_id: AUTHOR, done: false }),
				FATE('d2', 'delayed'),
				FATE('d3', 'delayed'),
				FATE('d4', 'broken_journey'),
			]),
		);
		expect(body).toContain('Write marginalia');
		expect(body).toMatch(ACF_NAME);
		expect(body).not.toContain('Who has arrived at court?');
		expect(body).not.toContain('form-textarea');
	});

	it('the broken-journey form draws the creation form with the name fixed, then the torn note as a field', () => {
		// Three fates taken (the chip falls to the first free one, broken journey), the fourth newcomer unresolved.
		const body = renderFor(
			PREPARER,
			mar([
				FATE('d1', 'other_retinue', { author_player_id: AUTHOR, done: false }),
				FATE('d2', 'broken_arrival', { author_player_id: AUTHOR, done: false }),
				FATE('d3', 'delayed'),
			]),
		);
		expect(textOf(body)).toContain('Resolve Sir Pell (1 remaining):');
		expect(body).toContain('acf-fixed-name');
		expect(body).toContain('Sir Pell');
		expect(body).toContain('New peer');
		expect(textOf(body)).toContain('What the journey cost them (arrives torn)');
		expect(body).not.toContain('form-textarea');
		expect(body).not.toContain('Who arrived');
	});
});
