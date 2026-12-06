import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRawSnippet } from 'svelte';
import { render } from 'svelte/server';
import type { Plan, Player, RowState } from '#lib/api/index.js';
import ResolvingCard from '../plans/ResolvingCard.svelte';
import { STEP_FRAME_KEY, type StepFrame } from '../plans/shared/stepFrame';
import { stepHeading, type StepHeading } from '#lib/stepHeading.js';
import { mainEventWaitingOn } from '#lib/waitingOn.js';
import { declarations } from './cssTestKit';
import { amendSeedKey } from '../plans/decree/shared';

/*
 * A watcher's copy (round 16): a player the game isn't waiting on sees the first
 * waiting player's screen grey. ONE switch does it, `data-watching` on the open step's
 * container, and it is driven by the same waitees as the who-line ("Waiting on ◆ lyn"),
 * so the grey and the line can't disagree. These pin the switch, the live flip, and the
 * recipe that re-points the text tokens.
 */

const players = [
	{ id: 1, display_name: 'alice' },
	{ id: 2, display_name: 'bob' },
	{ id: 3, display_name: 'cara' },
] as Player[];

// What the page does: the row state's acting_player_ids, through the one derivation the
// who-line reads, into the heading. Nothing else is asked.
function headingFor(acting: number[], viewer: number): StepHeading | null {
	const rowState = { kind: 'plan_resolving', plan_id: 99, acting_player_ids: acting } as RowState;
	const state = mainEventWaitingOn({ rowState, activeRoll: null, maxRefresh: 0 });
	return stepHeading({ ...state, stepLabel: 'pick options' }, viewer, players);
}

describe("the switch is the who-line's own fact", () => {
	it('is on for a viewer the game is not waiting on, and off for one it is', () => {
		expect(headingFor([1], 2)).toMatchObject({ yours: false, watching: true });
		expect(headingFor([1], 1)).toMatchObject({ yours: true, watching: false });
	});

	it("is off for every waitee when several are owed: a waitee never sees another's copy", () => {
		for (const viewer of [1, 2]) expect(headingFor([1, 2], viewer)?.watching).toBe(false);
		expect(headingFor([1, 2], 3)?.watching).toBe(true);
	});

	it('is never on for a state with no screen to copy', () => {
		expect(stepHeading({ waitees: [], stepLabel: 'final standings', alone: true }, 3, players)?.watching).toBe(false);
		const lobby = { waitees: [{ kind: 'label' as const, text: '1 more player to join' }], stepLabel: 'the lobby' };
		expect(stepHeading(lobby, 3, players)?.watching).toBe(false);
	});

	// The flip, live: nothing reloads, the next row state arrives and the same derivation
	// runs again, so the grey changes in the same render as the who-line.
	it('flips when the first waitee finishes and the step moves to the viewer', () => {
		const before = headingFor([1], 2);
		expect(before).toMatchObject({ watching: true, yours: false });
		const after = headingFor([2], 2);
		expect(after).toMatchObject({ watching: false, yours: true });
	});

	it('flips when the viewer readies and leaves "Waiting on"', () => {
		expect(headingFor([1, 2], 2)).toMatchObject({ watching: false, yours: true });
		const readied = headingFor([1], 2);
		expect(readied).toMatchObject({ watching: true, yours: false });
		expect(readied?.who).toEqual([{ player: players[0] }]);
	});

	// Whose screen the copy is: the FIRST player in the server's order, which is the who-line's first
	// name. A waitee has no copy; when the first finishes, the next is first.
	it("names the first waitee, in the server's order, as whose screen the copy is", () => {
		expect(headingFor([2, 1], 3)?.copyOf).toBe(2);
		expect(headingFor([1, 2], 3)?.copyOf).toBe(1);
		expect(headingFor([1, 2], 3)?.who).toEqual([{ player: players[0] }, { player: players[1] }]);
	});

	it('has no copy for a waitee, nor for a state with no player owed', () => {
		expect(headingFor([1, 2], 2)?.copyOf).toBeNull();
		expect(stepHeading({ waitees: [], stepLabel: 'final standings', alone: true }, 3, players)?.copyOf).toBeNull();
	});

	it('flips to the next waitee live, with no reload, when the first finishes', () => {
		expect(headingFor([1, 2], 3)?.copyOf).toBe(1);
		expect(headingFor([2], 3)?.copyOf).toBe(2);
	});

	it('never disagrees with the who-line, whoever is owed', () => {
		for (const acting of [[1], [2], [1, 2], [1, 2, 3], [3]]) {
			for (const viewer of [1, 2, 3]) {
				const h = headingFor(acting, viewer)!;
				expect(h.watching).toBe(!h.yours);
				expect(h.yours).toBe(acting.includes(viewer));
			}
		}
	});
});

describe("ResolvingCard: the open step's container", () => {
	const plan = { id: 9, plan_type: 'seek_answers', preparer_id: 1, preparation_notes: '' } as Plan;
	const frame = (heading: StepHeading | null, rollOpen = false) =>
		new Map([[STEP_FRAME_KEY, (): StepFrame => ({ roll: null, rollOpen, heading, claimRoll: () => () => {} })]]);
	const draw = (heading: StepHeading | null, rollOpen = false) =>
		render(ResolvingCard, {
			props: { plan, players, children: createRawSnippet(() => ({ render: () => '<p>the body</p>' })) },
			context: frame(heading, rollOpen),
		}).body;

	it("gives a copy's container the switch, and a waitee's none", () => {
		expect(draw(headingFor([1], 2))).toContain('<div data-watching="true">');
		expect(draw(headingFor([1], 1))).toContain('<div data-watching="false">');
	});

	it('keeps the finished lines outside the switch', () => {
		const body = draw(headingFor([1], 2));
		const finished = body.indexOf('prepared');
		expect(finished).toBeGreaterThan(-1);
		expect(finished).toBeLessThan(body.indexOf('data-watching="true"'));
	});

	it('holds the heading and the body inside the switch', () => {
		const body = draw(headingFor([1], 2));
		const inside = body.slice(body.indexOf('data-watching="true"'));
		expect(inside).toContain('<h2 class="step-heading');
		expect(inside).toContain('the body');
	});

	// The roll is drawn above the switch (in the finished lines' slot) and answers for its own
	// screen, so a readied roller keeps it live. The body below it is still the copy.
	it('greys the body during an open roll too, with the roll itself outside the switch', () => {
		const withRoll = new Map([
			[
				STEP_FRAME_KEY,
				(): StepFrame => ({
					roll: createRawSnippet(() => ({ render: () => '<p>the open roll</p>' })),
					rollOpen: true,
					heading: headingFor([1], 2),
					claimRoll: () => () => {},
				}),
			],
		]);
		const body = render(ResolvingCard, {
			props: { plan, players, children: createRawSnippet(() => ({ render: () => '<p>the body</p>' })) },
			context: withRoll,
		}).body;
		expect(body).toContain('<div data-watching="true">');
		const roll = body.indexOf('the open roll');
		expect(roll).toBeGreaterThan(-1);
		expect(roll).toBeLessThan(body.indexOf('data-watching="true"'));
		expect(body.slice(body.indexOf('data-watching="true"'))).toContain('the body');
	});

	it("leaves a waitee's body live during an open roll", () => {
		expect(draw(headingFor([1], 1), true)).toContain('<div data-watching="false">');
	});

	it('is off with no frame at all (the war drawer, a delay reveal)', () => {
		const body = render(ResolvingCard, {
			props: { plan, players, children: createRawSnippet(() => ({ render: () => '<p>x</p>' })) },
		}).body;
		expect(body).toContain('<div data-watching="false">');
	});
});

// The other two surfaces draw a copy outside ResolvingCard, so the switch is wired in their
// markup (a page needs a whole game to render): pin that each reads the heading's own flag.
describe('the preparation page and scene setup read the same flag', () => {
	const src = (rel: string) => readFileSync(join(__dirname, '..', rel), 'utf8');

	it("PlanPanel switches its preparation step on the heading's watching, and always for a viewer who is not the preparer", () => {
		// The flag is the heading's, so the grey and the who-line flip together; a viewer who is not
		// the focus player is a copy whatever the heading says, because the form's native `disabled`
		// is gone and a copy's controls answer only to this flag (lib/copyGuard.ts).
		// Pin: the case where the heading says live for a viewer who is not the preparer has no state a
		// server render or e2e game reaches. The step's wrapper itself (data-watching, guard, readonly box)
		// is tested in the browser, e2e prep_copy.spec.ts.
		const panel = src('PlanPanel.svelte');
		expect(panel).toContain('const prepWatching = $derived(!isFocusPlayer || (heading?.watching ?? false));');
	});

	it("MainEventView switches scene setup's heading and form on the heading's watching", () => {
		const page = src('phases/MainEventView.svelte');
		expect(page).toMatch(
			/const sceneCopy = \$derived\(\s*rowState\?\.kind === 'scene_setting' && \(heading \? heading\.watching : !isFocusPlayer\)/,
		);
		expect(page.match(/<div data-watching=\{stepCopy\}>/g)).toHaveLength(1);
		expect(page).toMatch(/const stepCopy = \$derived\(sceneCopy \|\| mcCopy \|\| takeoverCopy\)/);
		expect(page.match(/<div data-watching=\{sceneCopy\} use:copyGuard=\{sceneCopy\}>/g)).toHaveLength(1);
	});
});

// The page's own takeovers (a war's cost of battle and claims, the delay reveal) are drawn as the first
// waiting player, in the same copy switch, and keyed on whose copy it is.
describe('the war and delay-reveal takeovers are a copy of the first waitee', () => {
	const page = readFileSync(join(__dirname, '..', 'phases/MainEventView.svelte'), 'utf8');

	it("reads the heading's flag, draws as heading.copyOf, and keeps the war bands the viewer's own", () => {
		expect(page).toMatch(
			/const takeoverCopy = \$derived\(\(delayRevealActive \|\| warGateTakeover\) && !!heading\?\.watching\)/,
		);
		expect(page).toMatch(/const takeoverCopyOf = \$derived\(takeoverCopy \? \(heading\?\.copyOf \?\? null\) : null\)/);
		expect(page).toContain('copyContext(warCtx, takeoverCopyOf)');
		expect(page).toMatch(/<WarBands [^>]*ctx=\{warCtx\}/);
	});

	it('wraps both takeovers in the switch and the guard, keyed on whose copy it is', () => {
		expect(
			page.match(
				/<div data-watching=\{takeoverCopy\} use:copyGuard=\{takeoverCopy\}>\s*(?:<!--[\s\S]*?-->\s*)?\{#key takeoverCopyOf\}/g,
			),
		).toHaveLength(2);
		// …and no takeover panel is handed the viewer's own context any more.
		const takeovers = page.slice(page.indexOf('{:else if warGateTakeover}'), page.indexOf('{:else if activeScene'));
		expect(takeovers).not.toContain('ctx={warCtx}');
		expect(takeovers.match(/ctx=\{takeoverCtx\}/g)).toHaveLength(3);
	});
});

describe("the step's components are fresh when the viewer joins or leaves the waitees", () => {
	const src = (rel: string) => readFileSync(join(__dirname, '..', rel), 'utf8');

	// A copy's components hold the first waitee's seeds; carried across the flip to the viewer's own
	// turn they showed a stale box (an amend box seeded with the law as it stood at carol's turn).
	it('ResolvingCard keys its body on whose copy it is, so a copy that moves to the next waitee is fresh', () => {
		expect(src('plans/ResolvingCard.svelte')).toMatch(
			/\{#key watching \? \(f\?\.heading\?\.copyOf \?\? null\) : null\}\s*\{@render children\(\)\}\s*\{\/key\}/,
		);
	});

	// The same flip one level down: Decree's amend box seeds once per (plan, amender), so the copy of the
	// amender after carol is seeded with the law as it stands at THEIR turn.
	it('the amend box is seeded again for the next amender', () => {
		expect(amendSeedKey(9, 3)).not.toBe(amendSeedKey(9, 2));
		expect(amendSeedKey(9, 3)).toBe(amendSeedKey(9, 3));
		expect(amendSeedKey(9, null)).not.toBe(amendSeedKey(9, 3));
	});

	it("'Try again' on an eligibility error only refetches, so a copy lets it through", () => {
		expect(src('PlanPanel.svelte')).toMatch(
			/<button class="action-btn secondary" data-reads onclick=\{\(\) => loader\.load\(\)\}>Try again/,
		);
	});

	// Anything that only reads must stay live inside a copy (lib/copyGuard.ts), and the buffet's tabs
	// are a switch between two readings, not a pick.
	it("the buffet's tabs are marked as only reading", () => {
		expect(src('plans/shared/BuffetTabs.svelte')).toMatch(/role="tab"\s+data-reads/);
	});
});

describe('the recipe in app.css', () => {
	const css = readFileSync(join(__dirname, '..', '..', '..', 'app.css'), 'utf8');
	const rule = (selector: string) =>
		Object.fromEntries(
			declarations(css)
				.filter((d) => d.selector === selector)
				.map((d) => [d.prop, d.value]),
		);

	it('pushes the text tokens one shade down, from the primitives, and no further than faint', () => {
		expect(rule("[data-watching='true']")).toMatchObject({
			'--color-text': 'var(--parchment-250)', // main -> secondary
			'--color-text-secondary': 'var(--parchment-400)', // secondary -> faint
			'--color-text-faint': 'var(--parchment-400)', // faint is the floor
			'--color-text-gold': 'var(--parchment-250)', // deep gold text -> secondary
		});
	});

	it('does not touch what is not a word: no fill, border or player colour is re-pointed', () => {
		const names = Object.keys(rule("[data-watching='true']")).filter((p) => p.startsWith('--'));
		expect(names.sort()).toEqual(['--color-text', '--color-text-faint', '--color-text-gold', '--color-text-secondary']);
	});

	it("leaves the real shades to a viewer's own move inside a copy", () => {
		expect(rule("[data-watching='off']")).toMatchObject({
			'--color-text': 'var(--parchment-100)',
			'--color-text-secondary': 'var(--parchment-250)',
			'--color-text-faint': 'var(--parchment-400)',
			'--color-text-gold': 'var(--gold-400)',
		});
	});

	it("keeps the \"off\" block's shades equal to :root's, so a viewer's own move can't drift from the page", () => {
		const root = Object.fromEntries(
			declarations(css)
				.filter((d) => d.selector === ':root')
				.map((d) => [d.prop, d.value]),
		);
		const off = rule("[data-watching='off']");
		for (const t of ['--color-text', '--color-text-secondary', '--color-text-faint', '--color-text-gold']) {
			expect(off[t], t).toBe(root[t]);
		}
	});

	it('adds no box: the container is display: contents, so wrapping a step moves nothing', () => {
		expect(rule('[data-watching]')).toMatchObject({ display: 'contents' });
	});

	it('keeps the gold text token and the pick token equal to what they replace', () => {
		const root = Object.fromEntries(
			declarations(css)
				.filter((d) => d.selector === ':root')
				.map((d) => [d.prop, d.value]),
		);
		expect(root['--color-text-gold']).toBe(root['--color-accent']);
		expect(root['--color-theirs']).toBe(root['--color-text-secondary']);
	});
});
