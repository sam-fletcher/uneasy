import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import { pieceIn } from './pieceTestKit';
import MakeIntroductionsPanel from './MakeIntroductionsPanel.svelte';
import type { PlanContext } from './types';
import { copyContext } from '$lib/plans/copyContext';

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
	rollOutcome: 'make' | 'mar' | null; mi: Record<string, unknown>; choices?: unknown[];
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
		id: 9, plan_type: 'make_introductions', status: 'resolving', preparer_id: PREPARER,
		preparation_notes: 'x',
		resolution_data: JSON.stringify({
			make_introductions: branch.mi,
			make_mar_choices: branch.choices ?? [],
			...branch.marker,
		}),
	};
	const demand = {
		id: 12, plan_type: 'make_demands', status: 'resolved', result: 'make',
		preparer_id: WINNER, targeted_plan_id: 9,
		resolution_data: JSON.stringify({
			make_demands: { draft_choices: [{ option: 'perform_steps', player_id: WINNER }] },
		}),
	};
	const ctx = {
		gameID: 1, currentRow: 5, endingMode: null,
		plans: (branch.noWinner ? [target] : [target, demand]) as never,
		assets: [],
		players: [{ id: PREPARER, display_name: 'ravi' }, { id: WINNER, display_name: 'sol' }] as never,
		rankings: [], currentPlayerID, focusPlayerID: null, isFocusPlayer: false,
		rollActive: branch.rollActive ?? false, rollOutcome: branch.rollOutcome, activeRoll: null,
		onRollCreated: () => {}, onPlansChanged: () => {}, onPlanPrepared: () => {},
		readOnly: false, prepDraft: null, emitPrepDraft: () => {},
	} as PlanContext;
	return render(MakeIntroductionsPanel, { props: { ctx: copyContext(ctx, copyOf ?? null), plan: target as never, mode: 'resolve' } }).body;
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
	const DRAFTS = [{ id: 'd1', name: 'Lady Vane' }, { id: 'd2', name: 'Sir Pell' }];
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

		it('mar, the author of a peer: the marginalia form', () => {
			const body = marAs(WINNER, {
				mi: {
					...MAR_PENDING,
					mar_outcomes: [{ draft_id: 'd1', outcome: 'other_retinue', author_player_id: WINNER, done: false }],
				},
			});
			expect(body).toContain('Write marginalia');
			expect(body).toContain('joining your retinue');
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
				const body = renderFor(id, { ...MAR, ...DICE, mi: { peer_count: 2, drafts: DRAFTS }, rollActive: true, noWinner: true });
				expect(body).not.toContain('Dice roll in progress');
				expect(body).not.toContain('Resolve peer');
			}
		});

		it('make landing, roll on screen: no arrival form, and no dice wait', () => {
			const body = renderFor(PREPARER, {
				...MAKE, ...DICE, mi: { peer_count: 1, drafts: [DRAFTS[0]] }, rollActive: true, noWinner: true,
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
				rollOutcome: null, mi: { peer_count: 2, drafts: DRAFTS }, noWinner: true,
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

// ── The difficulty before the dice, and the watcher's view of the mar's fates ─────────
//
// The meter was already here; it is the shared one now (the same words), and what a
// player who is not settling a newcomer saw of the mar's fates was nothing at all. They
// now see the four fates, greyed out and inert, with the ones already handed out struck
// through, as the actor does. (The naming, the arrivals and the marginalia are text the
// player writes, not a pick: they are not mirrored, and nothing is streamed.)

const textOf = (html: string) => html.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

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
			peer_count: 2, mar_pending: true,
			drafts: [{ id: 'd1', name: 'Lady Vane' }, { id: 'd2', name: 'Ser Oak' }],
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
		expect(own).toMatch(/<span class="[^"]*\bfate-used\b[^"]*">Delayed/);
	});

	it('draws no fates board of its own: nothing is picked, and a viewer who is not settling gets the form', () => {
		const copy = renderFor(WINNER, TWO, PREPARER);
		expect(copy).toContain('Resolve peer');
	});

	it('keeps the settler\'s words: the copy is the form, not a neutral list', () => {
		const t = textOf(renderFor(WINNER, TWO, PREPARER));
		expect(t).toContain('Resolve Ser Oak (1 remaining):');
	});

	it('is gone once every newcomer has a fate', () => {
		const done: Branch = {
			...TWO,
			mi: { ...TWO.mi, mar_outcomes: [
				{ draft_id: 'd1', outcome: 'delayed', done: true },
				{ draft_id: 'd2', outcome: 'broken_journey', done: true },
			] },
		};
		expect(renderFor(WINNER, done, PREPARER)).not.toContain('Resolve peer');
	});
});
