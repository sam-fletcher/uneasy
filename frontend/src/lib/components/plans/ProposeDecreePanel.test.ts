import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import { screenOf } from './standInFixture';
import { namesUnwrapped } from '#lib/testing/html.js';
import { pieceIn } from './pieceTestKit';
import ProposeDecreePanel from './ProposeDecreePanel.svelte';
import type { PlanContext } from './types';
import { copyContext } from '#lib/plans/copyContext.js';

// Propose Decree showed no difficulty until the dice panel, and nothing said what a
// make or a mar of a law would do. Before the dice land (the council meeting, and the
// roll itself) everyone now sees the difficulty (the preparer's power rank) and a
// "What can happen" from the book's make and mar.

const PREPARER = 1;
const OTHER = 2;
const BYSTANDER = 3;
/** A decider's own screen as a watcher's copy draws it: whose assets the picker holds names them
 *  (design principle 10). */
const named = (own: string, name: string) =>
	namesUnwrapped(own).replaceAll('Your un-leveraged assets', `${name}'s un-leveraged assets`);
const textOf = (html: string) =>
	html
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/<span class="player-name"[^>]*>([^<]*)<\/span>/g, '$1')
		.replace(/<[^>]+>/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();

function renderPD(opts: {
	seat: number;
	phase: 'council' | 'rolling' | 'passed';
	outcome?: 'make' | 'mar' | null;
	adjusted?: number;
}): string {
	const pd: Record<string, unknown> = {
		signatory_id: PREPARER,
		signatory_player_ids: [PREPARER, OTHER],
		debate_started: true,
		law_text: 'No private armies.',
	};
	if (opts.phase === 'passed') pd.outcome = opts.outcome ?? 'make';
	const plan = {
		id: 9,
		plan_type: 'propose_decree',
		status: 'resolving',
		preparer_id: PREPARER,
		preparation_notes: 'No private armies.',
		resolution_data: JSON.stringify({ propose_decree: pd }),
	};
	const ctx = {
		gameID: 1,
		currentRow: 5,
		endingMode: null,
		plans: [plan] as never,
		assets: [] as never,
		players: [
			{ id: PREPARER, display_name: 'ravi' },
			{ id: OTHER, display_name: 'sol' },
			{ id: BYSTANDER, display_name: 'mei' },
		] as never,
		rankings: [
			{ id: 1, game_id: 1, category: 'power', player_id: PREPARER, rank: 3 },
			{ id: 2, game_id: 1, category: 'power', player_id: OTHER, rank: 2 },
			{ id: 3, game_id: 1, category: 'power', player_id: BYSTANDER, rank: 4 },
		] as never,
		currentPlayerID: opts.seat,
		focusPlayerID: null,
		isFocusPlayer: false,
		rollActive: opts.phase === 'rolling',
		rollOutcome: opts.phase === 'passed' ? (opts.outcome ?? 'make') : null,
		activeRoll: (opts.phase === 'rolling'
			? { id: 4, plan_id: 9, difficulty: 3, adjusted_difficulty: opts.adjusted ?? null, result: null }
			: null) as never,
		onRollCreated: () => {},
		onPlansChanged: () => {},
		onPlanPrepared: () => {},
		readOnly: false,
		prepDraft: null,
		emitPrepDraft: () => {},
	} as PlanContext;
	return render(ProposeDecreePanel, { props: { ctx, plan: plan as never, mode: 'resolve' } }).body;
}

describe('Propose Decree: the difficulty before the dice', () => {
	it.each(['council', 'rolling'] as const)("shows everyone the preparer's power rank in the %s step", (phase) => {
		for (const seat of [PREPARER, OTHER, BYSTANDER]) {
			expect(pieceIn(renderPD({ seat, phase }))).toMatchObject({
				value: 3,
				base: 3,
				from: 'easy',
				track: 'power',
				rank: 3,
				rankPlayer: PREPARER,
				pushes: [],
			});
		}
	});

	// The vote's reveal replaces "The vote moved it from 3 to 5": the rank stays ringed and the
	// vote is the bracket (R20-94). It can lower a difficulty too.
	it("shows the vote as a push off the preparer's rank once it has revealed, for everyone", () => {
		for (const seat of [PREPARER, OTHER, BYSTANDER]) {
			expect(pieceIn(renderPD({ seat, phase: 'rolling', adjusted: 5 }))).toMatchObject({
				value: 5,
				base: 3,
				from: 'easy',
				rank: 3,
				pushes: ['vote:2'],
			});
		}
		expect(pieceIn(renderPD({ seat: OTHER, phase: 'rolling', adjusted: 1 }))).toMatchObject({
			value: 1,
			base: 3,
			pushes: ['vote:-2'],
		});
	});

	it('is gone once the dice have landed and the law is being written', () => {
		for (const o of ['make', 'mar'] as const) {
			expect(pieceIn(renderPD({ seat: BYSTANDER, phase: 'passed', outcome: o }))).toBeNull();
		}
	});
});

describe('Propose Decree: "What can happen"', () => {
	const toggle = /<button[^>]*aria-expanded="false"[^>]*>[\s\S]*?What can happen/;

	it.each(['council', 'rolling'] as const)('is a collapsed row for everyone in the %s step', (phase) => {
		for (const seat of [PREPARER, OTHER, BYSTANDER]) expect(renderPD({ seat, phase })).toMatch(toggle);
	});

	it('is gone once the dice have landed: the law-writing steps say what is happening', () => {
		for (const o of ['make', 'mar'] as const)
			expect(renderPD({ seat: OTHER, phase: 'passed', outcome: o })).not.toContain('What can happen');
	});
});

// ── A watcher's copy: the first deciding player's own screen ──────────────────────────
//
// Round 16: a player the game isn't waiting on sees a 1:1 copy of the first waiting player's
// screen. For Decree that is ONE joiner's screen (not one per undecided player, and not a
// watcher-only line), and the signatory's "End the debate" is not drawn until its step.
// The panel is drawn AS the first waitee (copyContext, what PlanPanel does from the heading),
// so the test is literal: the copy, set beside that player's own screen, is the same markup.

describe("Propose Decree: a watcher's copy is the first waitee's own screen", () => {
	const RAVI = 1; // preparer, signs
	const SOL = 2;
	const MEI = 3;
	const asset = (id: number, name: string, owner_id: number, extra: Record<string, unknown> = {}) => ({
		id,
		name,
		owner_id,
		asset_type: 'resource',
		is_destroyed: false,
		is_main_character: false,
		is_leveraged: false,
		secret_count: 0,
		marginalia: [] as unknown[],
		...extra,
	});
	const ASSETS = [
		asset(10, 'The Old Charter', RAVI),
		asset(20, 'Sol Hold', SOL),
		asset(21, 'Sol Seal', SOL, { is_leveraged: true }),
		asset(30, 'Mei Ledger', MEI),
		asset(31, 'Mei Cloak', MEI),
		asset(32, 'Mei Wreck', MEI, { is_destroyed: true }),
	];

	function renderCouncil(opts: {
		seat: number | null;
		/** The first player the game waits on, when the viewer is not one of them. */
		copyOf?: number;
		declined?: number[];
		council?: number[];
		debateStarted?: boolean;
		rolling?: boolean;
		assets?: unknown[];
	}): string {
		const pd = {
			signatory_id: RAVI,
			signatory_player_ids: opts.council ?? [RAVI],
			declined_player_ids: opts.declined ?? [],
			debate_started: opts.debateStarted ?? true,
			law_text: 'No private armies.',
		};
		const plan = {
			id: 9,
			plan_type: 'propose_decree',
			status: 'resolving',
			preparer_id: RAVI,
			preparation_notes: 'No private armies.',
			resolution_data: JSON.stringify({ propose_decree: pd }),
		};
		const ctx = {
			gameID: 1,
			currentRow: 5,
			endingMode: null,
			plans: [plan] as never,
			assets: (opts.assets ?? ASSETS) as never,
			players: [
				{ id: RAVI, display_name: 'ravi' },
				{ id: SOL, display_name: 'sol' },
				{ id: MEI, display_name: 'mei' },
			] as never,
			rankings: [
				{ id: 1, game_id: 1, category: 'power', player_id: RAVI, rank: 1 },
				{ id: 2, game_id: 1, category: 'power', player_id: SOL, rank: 2 },
				{ id: 3, game_id: 1, category: 'power', player_id: MEI, rank: 3 },
			] as never,
			currentPlayerID: opts.seat,
			focusPlayerID: null,
			isFocusPlayer: false,
			rollActive: opts.rolling ?? false,
			rollOutcome: null,
			activeRoll: (opts.rolling
				? { id: 4, plan_id: 9, difficulty: 1, adjusted_difficulty: null, result: null }
				: null) as never,
			onRollCreated: () => {},
			onPlansChanged: () => {},
			onPlanPrepared: () => {},
			readOnly: false,
			prepDraft: null,
			emitPrepDraft: () => {},
		} as PlanContext;
		const drawn = copyContext(ctx, opts.copyOf ?? null);
		return render(ProposeDecreePanel, {
			context: screenOf(drawn.currentPlayerID, drawn.copy),
			props: { ctx: drawn, plan: plan as never, mode: 'resolve' },
		}).body;
	}

	const joinButtons = (html: string) => (html.match(/<button[^>]*>\s*(Join|Decline)\s*<\/button>/g) ?? []).length;

	it("is the first decider's screen, markup for markup", () => {
		const own = named(renderCouncil({ seat: SOL }), 'sol');
		for (const viewer of [RAVI, null]) expect(namesUnwrapped(renderCouncil({ seat: viewer, copyOf: SOL }))).toBe(own);
	});

	it("is ONE joiner's screen, not one per undecided player", () => {
		const t = textOf(renderCouncil({ seat: RAVI, copyOf: SOL }));
		expect(t.match(/Join the council/g)).toHaveLength(1);
		// sol's own assets, not mei's: the picker is sol's.
		expect(t).toContain('Sol Hold');
		expect(t).not.toContain('Mei Ledger');
		expect(t).not.toContain('Sol Seal'); // leveraged already: not on offer to sol either
	});

	it("draws the actor's own words and buttons, and no watcher-only line", () => {
		const t = textOf(renderCouncil({ seat: RAVI, copyOf: SOL }));
		expect(t).toContain('Leverage one of your assets to join the debate.');
		expect(joinButtons(renderCouncil({ seat: RAVI, copyOf: SOL }))).toBe(2);
		for (const gone of [
			'may join',
			'Their un-leveraged',
			'You declined',
			'already seated',
			'is finalizing',
			'is amending',
		]) {
			expect(t).not.toContain(gone);
		}
	});

	it('has no "End the debate" for the signatory while anyone has yet to decide', () => {
		// ravi signs, and is not waited on until sol and mei have both decided: the copy is sol's.
		expect(textOf(renderCouncil({ seat: RAVI, copyOf: SOL }))).not.toContain('End the debate');
		// A watcher who is not the signatory sees none either.
		expect(textOf(renderCouncil({ seat: MEI, council: [RAVI, MEI], copyOf: SOL }))).not.toContain('End the debate');
	});

	it("is the signatory's own screen once everyone has decided", () => {
		const own = renderCouncil({ seat: RAVI, council: [RAVI, SOL], declined: [MEI] });
		expect(textOf(own)).toContain('End the debate');
		expect(renderCouncil({ seat: SOL, council: [RAVI, SOL], declined: [MEI], copyOf: RAVI })).toBe(own);
	});

	it('flips to the next decider when the first one decides', () => {
		const before = renderCouncil({ seat: RAVI, copyOf: SOL });
		const after = renderCouncil({ seat: RAVI, copyOf: MEI, council: [RAVI, SOL] });
		expect(before).not.toBe(after);
		expect(textOf(after)).toContain('Mei Ledger');
		expect(namesUnwrapped(after)).toBe(named(renderCouncil({ seat: MEI, council: [RAVI, SOL] }), 'mei'));
	});

	it("is the preparer's screen before the debate opens, with no word about who may join", () => {
		const own = renderCouncil({ seat: RAVI, debateStarted: false });
		const copy = renderCouncil({ seat: SOL, debateStarted: false, copyOf: RAVI });
		expect(copy).toBe(own);
		expect(textOf(copy)).toContain('Open the debate');
		expect(textOf(copy)).not.toContain('once ravi has stated the decree');
	});

	it('says when the actor has nothing to leverage, so can only decline, naming them in a copy', () => {
		const assets = ASSETS.filter((a) => a.owner_id !== MEI);
		const t = textOf(renderCouncil({ seat: RAVI, copyOf: MEI, assets }));
		expect(t).toMatch(/mei has no un-leveraged assets to offer, and can only decline\./);
		expect(t).toMatch(/mei's un-leveraged assets/);
		const own = textOf(renderCouncil({ seat: MEI, assets }));
		expect(own).toContain('You have no un-leveraged assets to offer — you can only decline.');
		expect(own).toContain('Your un-leveraged assets');
	});

	it('is gone once the roll is called', () => {
		expect(textOf(renderCouncil({ seat: RAVI, rolling: true, copyOf: SOL }))).not.toContain('Join the council');
	});

	it("shows the amender's screen on a mar, and the addendum actor's after it", () => {
		const pd = (extra: Record<string, unknown>) => ({
			signatory_id: RAVI,
			signatory_player_ids: [RAVI, SOL, MEI],
			outcome: 'mar',
			law_text: 'No private armies.',
			amendment_order: [SOL, MEI],
			...extra,
		});
		const draw = (pdv: object, seat: number, copyOf?: number) => {
			const plan = {
				id: 9,
				plan_type: 'propose_decree',
				status: 'resolving',
				preparer_id: RAVI,
				preparation_notes: 'x',
				resolution_data: JSON.stringify({ propose_decree: pdv }),
			};
			const ctx = {
				gameID: 1,
				currentRow: 5,
				endingMode: null,
				plans: [plan] as never,
				assets: ASSETS as never,
				players: [
					{ id: RAVI, display_name: 'ravi' },
					{ id: SOL, display_name: 'sol' },
					{ id: MEI, display_name: 'mei' },
				] as never,
				rankings: [] as never,
				currentPlayerID: seat,
				focusPlayerID: null,
				isFocusPlayer: false,
				rollActive: false,
				rollOutcome: 'mar',
				activeRoll: null as never,
				onRollCreated: () => {},
				onPlansChanged: () => {},
				onPlanPrepared: () => {},
				readOnly: false,
				prepDraft: null,
				emitPrepDraft: () => {},
			} as PlanContext;
			return render(ProposeDecreePanel, {
				props: { ctx: copyContext(ctx, copyOf ?? null), plan: plan as never, mode: 'resolve' },
			}).body;
		};
		// sol amends first: ravi's copy is sol's screen, with its textarea and both buttons.
		const amend = draw(pd({ amended_by: [] }), RAVI, SOL);
		expect(amend).toBe(draw(pd({ amended_by: [] }), SOL));
		expect(amend).toContain('<textarea');
		expect(textOf(amend)).toContain('Submit amendment');
		expect(textOf(amend)).not.toContain('The council is amending');
		// Amendments done: the signatory's addendum.
		const addendum = draw(pd({ amended_by: [SOL, MEI] }), MEI, RAVI);
		expect(addendum).toBe(draw(pd({ amended_by: [SOL, MEI] }), RAVI));
		expect(textOf(addendum)).toContain('Place addendum');
	});
});
