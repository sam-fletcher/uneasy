import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import { pieceIn } from './pieceTestKit';
import MakeDemandsPanel from './MakeDemandsPanel.svelte';
import type { PlanContext } from './types';
import { copyContext } from '#lib/plans/copyContext.js';
import { namesUnwrapped } from '#lib/testing/html.js';

// A demand's difficulty used to be the dice panel's bare figure, and its four options were
// described only once the draft began. Before the dice land everyone now sees how hard
// the roll is and why (the target plan's own difficulty, plus the gap in power), and a
// "What can happen" that says what each option does against this target.

const ADA = 1; // demands
const BEA = 2; // prepared the target plan
const CYR = 3; // bystander
// A name in a sentence is its own span (<PlayerName>); fold it into the words around it first, or
// "bea’s" would read "bea ’s".
const textOf = (html: string) =>
	html
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/<span class="player-name[^>]*>([^<]*)<\/span>/g, '$1')
		.replace(/<[^>]+>/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();

function renderMD(opts: {
	seat: number;
	outcome?: 'make' | 'mar' | null;
	rolled?: boolean;
	/** The draft picks so far, in order. */
	draft?: { option: string; player_id: number }[];
	/** The first player the game waits on, when the viewer is not one of them: the copy is theirs. */
	copyOf?: number;
	/** More plans on the table (the demander's, for a counter-demand to name). */
	morePlans?: unknown[];
	counterPlaced?: boolean;
	/** The plan's whole resolution_data, when a test needs the state a draft/counter can't build. */
	data?: object;
}): string {
	const target = {
		id: 20,
		plan_type: 'seek_answers',
		status: 'pending',
		preparer_id: BEA,
		row_number: 5,
		resolution_data: null,
	};
	const demand = {
		id: 21,
		plan_type: 'make_demands',
		status: 'resolving',
		preparer_id: ADA,
		targeted_plan_id: 20,
		row_number: 5,
		preparation_notes: 'That plan is mine to direct.',
		resolution_data: opts.data
			? JSON.stringify(opts.data)
			: opts.draft || opts.counterPlaced
				? JSON.stringify({
						make_demands: { draft_choices: opts.draft ?? [], counter_demand_placed: opts.counterPlaced ?? false },
					})
				: null,
	};
	const ctx = {
		gameID: 1,
		currentRow: 5,
		endingMode: null,
		plans: [target, demand, ...(opts.morePlans ?? [])] as never,
		assets: [] as never,
		players: [
			{ id: ADA, display_name: 'ada' },
			{ id: BEA, display_name: 'bea' },
			{ id: CYR, display_name: 'cyr' },
		] as never,
		rankings: [
			{ id: 1, game_id: 1, category: 'knowledge', player_id: BEA, rank: 2 },
			{ id: 2, game_id: 1, category: 'power', player_id: BEA, rank: 1 },
			{ id: 3, game_id: 1, category: 'power', player_id: ADA, rank: 4 },
		] as never,
		currentPlayerID: opts.seat,
		focusPlayerID: null,
		isFocusPlayer: false,
		rollActive: opts.outcome == null,
		rollOutcome: opts.outcome ?? null,
		// A demand rolls the moment it starts resolving, at the difficulty the server worked out.
		activeRoll: (opts.rolled === false
			? null
			: { id: 4, plan_id: 21, difficulty: 5, adjusted_difficulty: null, result: null }) as never,
		onRollCreated: () => {},
		onPlansChanged: () => {},
		onPlanPrepared: () => {},
		readOnly: false,
		prepDraft: null,
		emitPrepDraft: () => {},
	} as PlanContext;
	return render(MakeDemandsPanel, {
		props: { ctx: copyContext(ctx, opts.copyOf ?? null), plan: demand as never, mode: 'resolve' },
	}).body;
}

// ── The narration, before the roll ──────────────────────────────────────────────────────
//
// The demander says why their character wants control and what they are doing to take it, and only
// then does the roll open (ruled 2026-12-03). ada demands, bea prepared the target plan, cyr is
// a bystander; no stand-in is possible on a demand, so ada is always the one who acts.

describe('Make Demands: the narration before the roll', () => {
	const open = (seat: number, copyOf?: number) => renderMD({ seat, rolled: false, outcome: null, copyOf });

	it("gives the demander the book's prompt, one field and a submit that opens the roll", () => {
		const body = open(ADA);
		expect(textOf(body)).toContain('Demand that the target player allows you to take charge');
		expect(body.match(/<textarea/g)).toHaveLength(1);
		expect(body).toMatch(/<button[^>]*disabled[^>]*>\s*Post &amp; open the roll/);
	});

	it("is the demander's own screen for the target's preparer and a third player, but for the gap's names", () => {
		// The difficulty's gap is a fact (design principle 10): "you" on ada's own screen, ada in a copy.
		const own = namesUnwrapped(open(ADA));
		expect(own).toContain('outranks you');
		for (const viewer of [BEA, CYR]) {
			const copy = open(viewer, ADA);
			expect(namesUnwrapped(copy)).toBe(own.replaceAll('outranks you', 'outranks ada'));
			expect(copy).toContain('outranks ada."');
			expect(copy).not.toContain('outranks you');
		}
	});

	it('sits under the difficulty and "What can happen", which now stand over a real step', () => {
		const t = textOf(open(CYR, ADA));
		expect(t.indexOf('Difficulty')).toBeGreaterThan(-1);
		expect(t.indexOf('What can happen')).toBeGreaterThan(t.indexOf('Difficulty'));
		expect(t.indexOf('Make your demand')).toBeGreaterThan(t.indexOf('What can happen'));
	});

	it('is never drawn for a demand that is already past it, with or without the flag', () => {
		const rolling = renderMD({ seat: ADA, outcome: null }); // the roll exists
		expect(rolling).not.toContain('<textarea');
		// Parked on old code: no flag, the roll resolved and left the table, only the stored state remains.
		for (const data of [
			{ make_demands: { outcome: 'make' } },
			{ make_demands: { outcome: 'mar' } },
			{ make_demands: { draft_choices: [{ option: 'perform_steps', player_id: BEA }] } },
			{ make_demands: { counter_demand_placed: true } },
			{ make_demands: { narration_done: true } },
		]) {
			expect(renderMD({ seat: ADA, rolled: false, outcome: null, data })).not.toContain('<textarea');
		}
	});

	it('waits for the re-aim first when the plan is paused for one', () => {
		expect(renderMD({ seat: ADA, rolled: false, outcome: null, data: { reaim: { owed: true } } })).not.toContain(
			'<textarea',
		);
	});
});

describe('Make Demands: the difficulty before the dice', () => {
	it("shows everyone how hard the roll is: the target plan's own piece plus the power gap as a bracket", () => {
		for (const seat of [ADA, BEA, CYR]) {
			// The base is the target plan's own piece (bea's knowledge rank, from the easy end); the
			// power gap is the push, and the chip is bea's whoever is looking.
			expect(pieceIn(renderMD({ seat }))).toMatchObject({
				value: 5,
				base: 2,
				from: 'easy',
				track: 'knowledge',
				rank: 2,
				rankPlayer: BEA,
				pushes: ['gap:3'],
			});
		}
	});

	it("is the roll's own value once it exists, not the client's sum", () => {
		// A roll made at 6 shows 6, whatever the rankings add up to.
		expect(pieceIn(renderMD({ seat: CYR }))?.value).toBe(5);
	});

	it('is gone once the dice have landed', () => {
		for (const o of ['make', 'mar'] as const) expect(pieceIn(renderMD({ seat: CYR, outcome: o }))).toBeNull();
	});

	it('says what the demand targets in the preparation line, not as a lead line in the open step', () => {
		const t = textOf(renderMD({ seat: CYR })).replace(/\s+'s/g, "'s");
		expect(t).not.toContain('Targeting');
		const at = t.search(/prepared Make Demands against bea's Seek Answers \(row \d+\)/);
		expect(at, 'the preparation line carries the target').toBeGreaterThan(-1);
		expect(at).toBeLessThan(t.indexOf('Difficulty'));
	});
});

describe('Make Demands: "What can happen"', () => {
	const toggle = /<button[^>]*aria-expanded="false"[^>]*>[\s\S]*?What can happen/;

	it('is a collapsed row for everyone before the dice land', () => {
		for (const seat of [ADA, BEA, CYR]) expect(renderMD({ seat })).toMatch(toggle);
	});

	it("is gone once the dice have landed: the draft's cards carry the same descriptions", () => {
		for (const o of ['make', 'mar'] as const)
			expect(renderMD({ seat: CYR, outcome: o })).not.toContain('What can happen');
	});
});

// ── The draft and the counter-demand: a watcher's copy ──────────────────────────────────
//
// Round 16: a player the game isn't waiting on sees the first waiting player's own screen. For
// the draft that is the next picker's four cards and Pick button; for a mar, the counter-demand
// choice. (The old watcher board, and the counter-demand copy that was only a heading, are gone:
// neither is on the actor's own screen. The draft's four cards stay, the taken ones greyed with
// "Taken by …", ruled 2026-12-02.) With ada the demander at power rank 4 and bea the target's preparer at
// rank 1, bea picks first, then ada, alternating.

describe('Make Demands: the draft, as a watcher sees it', () => {
	const make = (extra: Partial<Parameters<typeof renderMD>[0]> = {}) => ({ outcome: 'make' as const, ...extra });
	const AFTER_ONE = [{ option: 'perform_steps', player_id: BEA }];

	it("is the next picker's own screen, markup for markup", () => {
		const own = renderMD({ seat: BEA, ...make({ draft: [] }) });
		for (const viewer of [ADA, CYR]) expect(renderMD({ seat: viewer, ...make({ draft: [], copyOf: BEA }) })).toBe(own);
		const ownAda = renderMD({ seat: ADA, ...make({ draft: AFTER_ONE }) });
		expect(renderMD({ seat: CYR, ...make({ draft: AFTER_ONE, copyOf: ADA }) })).toBe(ownAda);
	});

	it('has all four cards, with what each does against this target, and the Pick button', () => {
		const t = textOf(renderMD({ seat: CYR, ...make({ draft: [], copyOf: BEA }) }));
		for (const title of ['Control leverage', 'Keep or change target', 'Keep assets', 'Perform steps'])
			expect(t).toContain(title);
		expect(t).toContain('Choose how many of your assets go onto their roll.'.replace('your', 'bea’s'));
		expect(t).toContain('Pick option');
		expect(t).toContain('0 of 4 picked.');
	});

	it('keeps the taken option on the board, greyed, saying who took it (ruled 2026-12-02)', () => {
		const t = textOf(renderMD({ seat: CYR, ...make({ draft: AFTER_ONE, copyOf: ADA }) }));
		expect(t).toContain('1 of 4 picked.');
		expect(t).toContain('Perform steps');
		expect(t).toContain('Taken by bea');
	});

	it('keeps the actor\'s own words: "pick whichever", not a neutral twin', () => {
		const draft = [
			{ option: 'control_leverage', player_id: BEA },
			{ option: 'perform_steps', player_id: ADA },
		];
		const t = textOf(renderMD({ seat: CYR, ...make({ draft, copyOf: BEA }) }));
		expect(t).toContain('pick whichever');
		expect(t).not.toContain("None of what's left does anything against this plan.");
	});

	it('is gone once the draft is complete: the committed winners are all there is', () => {
		const draft = [
			{ option: 'control_leverage', player_id: BEA },
			{ option: 'perform_steps', player_id: ADA },
			{ option: 'keep_assets', player_id: BEA },
			{ option: 'keep_or_change_target', player_id: ADA },
		];
		for (const seat of [ADA, BEA, CYR]) {
			const body = renderMD({ seat, ...make({ draft }) });
			expect(textOf(body)).toContain('Draft complete');
			expect(textOf(body)).not.toContain('Pick option');
		}
	});

	it('is not drawn before the dice land', () => {
		expect(textOf(renderMD({ seat: CYR }))).not.toContain('Pick option');
	});
});

describe('Make Demands: the counter-demand, as a watcher sees it', () => {
	const demanderPlan = {
		id: 30,
		plan_type: 'seek_answers',
		status: 'pending',
		preparer_id: ADA,
		row_number: 6,
		resolution_data: null,
	};

	it("is the target plan preparer's own screen, no longer only a heading", () => {
		const own = renderMD({ seat: BEA, outcome: 'mar', morePlans: [demanderPlan] });
		const copy = renderMD({ seat: CYR, outcome: 'mar', morePlans: [demanderPlan], copyOf: BEA });
		expect(copy).toBe(own);
		const t = textOf(copy);
		expect(t).toContain('The demand was marred. You may place a free counter-demand');
		expect(t).toContain('Seek Answers (row 6)');
		expect(t).toContain('Place counter-demand');
	});

	it("is the demand preparer's completion once the counter is placed", () => {
		const t = textOf(renderMD({ seat: CYR, outcome: 'mar', counterPlaced: true, copyOf: ADA }));
		expect(t).toContain('Counter-demand recorded');
	});
});
