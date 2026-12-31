import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { createRawSnippet } from 'svelte';
import { render } from 'svelte/server';
import type { Plan, Player, RowState } from '#lib/api/index.js';
import ResolvingCard from '../plans/ResolvingCard.svelte';
import { STEP_FRAME_KEY, type StepFrame } from '../plans/shared/stepFrame';
import { stepHeading, type StepHeading } from '#lib/table/stepHeading.js';
import { mainEventWaitingOn } from '#lib/table/waitingOn.js';
import { compoundOnly, declarations, stripComments, styleOf, winning, type El } from './cssTestKit';

/*
 * A watcher's copy: a player the game isn't waiting on sees the first waiting player's
 * screen, muted as a whole (2026-12-08; it was grey words until then). ONE switch does it,
 * `data-watching` on the open step's container, and it is driven by the same waitees as the
 * who-line ("Waiting on ◆ lyn"), so the fade and the line can't disagree. These pin the
 * switch, the live flip, the recipe that fades it, and the two things the fade must not do.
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
		// is gone and a copy's controls answer only to this flag (lib/plans/copyGuard.ts).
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
		expect(
			page.match(/<div data-watching=\{sceneCopy\} \{@attach fromAction\(copyGuard, \(\) => sceneCopy\)\}>/g),
		).toHaveLength(1);
	});
});

// The page's own takeovers (a war's cost of battle and claims, the delay reveal, a delayed newcomer) are
// drawn as the first waiting player, in the same copy switch, and keyed on whose copy it is.
describe('the page’s own takeovers are a copy of the first waitee', () => {
	const page = readFileSync(join(__dirname, '..', 'phases/MainEventView.svelte'), 'utf8');

	it("reads the heading's flag, draws as heading.copyOf, and keeps the war bands the viewer's own", () => {
		expect(page).toMatch(
			/const takeoverCopy = \$derived\(\(delayRevealActive \|\| warGateTakeover \|\| lateArrival != null\) && !!heading\?\.watching\)/,
		);
		expect(page).toMatch(/const takeoverCopyOf = \$derived\(takeoverCopy \? \(heading\?\.copyOf \?\? null\) : null\)/);
		expect(page).toContain('copyContext(warCtx, takeoverCopyOf)');
		expect(page).toMatch(/<WarBands [^>]*ctx=\{warCtx\}/);
	});

	it('wraps each takeover in the switch and the guard', () => {
		expect(
			page.match(/<div data-watching=\{takeoverCopy\} \{@attach fromAction\(copyGuard, \(\) => takeoverCopy\)\}>/g),
		).toHaveLength(3);
		// …and no takeover panel is handed the viewer's own context any more.
		const takeovers = page.slice(page.indexOf('{:else if warGateTakeover}'), page.indexOf('{:else if activeScene'));
		expect(takeovers).not.toContain('ctx={warCtx}');
		expect(takeovers.match(/ctx=\{takeoverCtx\}/g)).toHaveLength(3);
	});
});

// A war's copy is drawn fresh when whose copy it is changes, but the viewer's own move beside it (the Join
// pick and its half-made payment) is not: the war's takeovers are not keyed on the page, and the panel keys
// only its copy part. The Liaise takeover has no move of the viewer's, so the page still keys it.
describe("a war's copy is keyed on whose copy it is, and the viewer's own move is outside the key", () => {
	const src = (rel: string) => readFileSync(join(__dirname, '..', rel), 'utf8');

	it('MakeWarPanel keys the copy part and leaves .own-moves after the key', () => {
		const panel = src('plans/MakeWarPanel.svelte');
		expect(panel).toMatch(/const copyOfKey = \$derived\(ctx\.copy \? ctx\.currentPlayerID : null\)/);
		const keyed = panel.slice(panel.indexOf('{#key copyOfKey}'), panel.indexOf('{/key}'));
		expect(keyed).toContain('<DelayReveal');
		expect(keyed).toContain('<WarStatus');
		expect(keyed).not.toContain('<WarJoin');
		expect(panel.indexOf('{/key}')).toBeLessThan(panel.indexOf('class="own-moves"'));
	});

	// A scan for one spelling: `{#key takeoverCtx.currentPlayerID}` would get past it. The e2e spec "an
	// outsider’s Join pick and payment survive the payer changing" (make_war.spec.ts) is the real guard.
	it("the page keys no war panel on whose copy it is (that would rebuild the viewer's Join pick)", () => {
		const page = src('phases/MainEventView.svelte');
		const takeovers = page.slice(page.indexOf('{:else if warGateTakeover}'), page.indexOf('{:else if activeScene'));
		expect(takeovers.match(/\{#key takeoverCopyOf\}/g)).toHaveLength(1);
		const key = takeovers.indexOf('{#key takeoverCopyOf}');
		expect(takeovers.slice(key, takeovers.indexOf('{/key}', key))).toContain('planType="clandestinely_liaise"');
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

	it("'Try again' on an eligibility error only refetches, so a copy lets it through", () => {
		expect(src('PlanPanel.svelte')).toMatch(
			/<button class="action-btn secondary not-a-move" data-reads onclick=\{\(\) => loader\.load\(\)\}>Try again/,
		);
	});

	// Anything that only reads must stay live inside a copy (lib/plans/copyGuard.ts), and the buffet's tabs
	// are a switch between two readings, not a pick.
	it("the buffet's tabs are marked as only reading", () => {
		expect(src('plans/shared/BuffetTabs.svelte')).toMatch(/role="tab"\s+data-reads/);
	});
});

describe('the recipe in app.css', () => {
	const css = readFileSync(join(__dirname, '..', '..', '..', 'app.css'), 'utf8');
	const rules = declarations(css).map((d) => ({ ...d, selector: d.selector.replace(/\s+/g, ' ') }));
	const rule = (selector: string) =>
		Object.fromEntries(rules.filter((d) => d.selector === selector).map((d) => [d.prop, d.value]));
	// The one rule that fades a copy: the only rule in app.css that sets a filter.
	const fade = rules.filter((d) => d.prop === 'filter');
	const fadeSelector = fade[0]?.selector ?? '';
	const own = ":is([data-watching='off'], [data-own])";

	it('mutes the copy with one filter and one opacity, both read from tokens of their own', () => {
		expect(fade).toHaveLength(1);
		expect(fade[0].value).toBe('grayscale(var(--watching-grayscale))');
		expect(rules.filter((d) => d.selector === fadeSelector && d.prop === 'opacity')[0]?.value).toBe(
			'var(--watching-opacity)',
		);
		// The numbers the owner ruled: 30% grey (2026-12-11; 50% from 2026-12-08), 80% opacity. They are the levers.
		expect(rule(':root')).toMatchObject({ '--watching-grayscale': '0.3', '--watching-opacity': '0.8' });
	});

	it("re-points no colour: a copy's words keep the actor's shades and meaning colours keep their meaning", () => {
		const copyRules = rules.filter((d) => d.selector.includes('data-watching'));
		expect(copyRules.filter((d) => d.prop.startsWith('--') || d.prop === 'color')).toEqual([]);
		expect(css).not.toContain('.notice-text');
	});

	it('adds no box: the container is display: contents, so wrapping a step moves nothing', () => {
		expect(rule('[data-watching]')).toMatchObject({ display: 'contents' });
	});

	// Why the fade is on the container's CHILDREN: `display: contents` takes no filter, and a child can't
	// undo its parent's opacity. These are the guard that no fade lands on a box holding the viewer's own
	// part (the who-line, an `off` block); the e2e audit (fadeAudit in tests/e2e/helpers) checks the same
	// on a real page.
	it('fades only the children of a copy, so each stays an item of its parent and keeps the gap', () => {
		expect(fadeSelector).toContain("[data-watching='true']");
		expect(fadeSelector).toMatch(/\) > :not\(/);
	});

	it("never fades a box that holds the viewer's own part", () => {
		expect(fadeSelector).toContain(`:not(:has(${own})`);
	});

	it("never fades the viewer's own part, or anything inside it", () => {
		expect(fadeSelector).toContain("[data-watching='off'], [data-own], [data-watching='off'] *)");
	});

	it('moves the fade down past an ancestor of an own part, so the siblings along the way still fade', () => {
		expect(fadeSelector).toContain(`[data-watching='true'] :has(${own})`);
	});
});

// A filter makes the box it sits on the containing block of every `position: fixed` descendant, so a
// fixed box opened inside a copy would be pinned to the faded box and not the screen. Nothing fixed opens
// inside a copy today; this keeps it so by naming every place that declares one.
describe('nothing position: fixed opens inside a copy', () => {
	const SRC = join(__dirname, '..', '..', '..');
	const walk = (dir: string): string[] =>
		readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
			e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)],
		);
	const files = walk(SRC).filter((f) => /\.(svelte|css|ts)$/.test(f) && !/\.test\.ts$/.test(f));
	const rel = (f: string) => relative(SRC, f).split(sep).join('/');
	const declaring = (pattern: RegExp) =>
		files
			.filter((f) => pattern.test(stripComments(readFileSync(f, 'utf8'))))
			.map(rel)
			.sort();

	// Each of these has been checked to open outside a copy. A new one must be checked the same way
	// (and shown outside a copy by the e2e audit) before it is added.
	const OUTSIDE = [
		'lib/components/RetinueSheet.svelte', // portalled to <body>: the asset sheet, the war, rankings and tones sheets
		'lib/components/peek/PeekLayer.svelte', // the asset peek: drawn by the table page, a portalled sheet or the claim modal, never inside a plan's copy
		'lib/components/roll/RollSheet.svelte', // the tap shield after the roll's sheet is left: drawn by the table page
		'lib/components/shared/modalShell.css', // .modal-backdrop and .modal-sheet: RetinueSheet, and the Prologue's claim modal, which only opens on its own player's screen
	];

	it('declares position: fixed only where it is known to open outside a copy', () => {
		expect(declaring(/position\s*:\s*fixed/)).toEqual(OUTSIDE);
	});

	it('draws the modal shell classes only in the sheet that portals and the claim modal', () => {
		expect(declaring(/modal-backdrop|modal-sheet\b/).filter((f) => f.endsWith('.svelte'))).toEqual([
			'lib/components/RetinueSheet.svelte',
			'lib/components/phases/ClaimChoiceModal.svelte',
		]);
	});
});

// The owner's ruling (2026-12-08): a copy's buttons, chips, cards and boxes are drawn exactly as the actor
// sees them, and only the fade dims them. copyGuard keeps them still, and marks each `aria-disabled` for
// assistive tech, with `data-copy-inert` so a stylesheet can tell the guard's mark from a real lock. The
// real lock (the actor's own screen draws it too) keeps its look inside a copy.
describe("a copy's controls are drawn as the actor's own, and only the fade dims them", () => {
	const SRC = join(__dirname, '..', '..', '..');
	const read = (rel: string) => readFileSync(join(__dirname, rel), 'utf8');
	const walk = (dir: string): string[] =>
		readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
			e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)],
		);
	const sheets = walk(SRC).filter((f) => /\.(css|svelte)$/.test(f));
	const cssOf = (f: string) =>
		f.endsWith('.css') ? stripComments(readFileSync(f, 'utf8')) : styleOf(readFileSync(f, 'utf8'));

	it("nothing but the fade rule styles on `[data-watching='true']`", () => {
		const offenders = sheets.flatMap((f) =>
			declarations(cssOf(f))
				.filter((d) => /data-watching\s*=\s*['"]?true/.test(d.selector))
				.filter(
					(d) => !(f.endsWith('app.css') && d.prop === 'filter') && !(f.endsWith('app.css') && d.prop === 'opacity'),
				)
				// The fade coming in: app.css animates the same boxes while `data-dimming` is set.
				.filter((d) => !(f.endsWith('app.css') && d.prop === 'animation' && d.selector.includes('[data-dimming]')))
				.map((d) => `${relative(SRC, f)}: ${d.selector} { ${d.prop} }`),
		);
		expect(offenders).toEqual([]);
	});

	// The guard's marker may appear in a stylesheet only to be excluded: `:not([data-copy-inert])`.
	it("names the guard's marker only to leave it out of a look, never to restyle on it", () => {
		const offenders = sheets.flatMap((f) =>
			declarations(cssOf(f))
				.filter((d) => d.selector.replace(/:not\(\[data-copy-inert\]\)/g, '').includes('data-copy-inert'))
				.map((d) => `${relative(SRC, f)}: ${d.selector}`),
		);
		expect(offenders).toEqual([]);
	});

	const LOCKED: El = { attrs: { 'aria-disabled': 'true' } };
	const GUARDED: El = { attrs: { 'aria-disabled': 'true', 'data-copy-inert': '' } };
	const cases: [file: string, cls: string, props: string[]][] = [
		['chip.css', 'chip', ['border-color', 'color', 'cursor']],
		['optionCard.css', 'option-card', ['border-color', 'color', 'cursor']],
		['actionButton.css', 'action-btn', ['background', 'border-color', 'color', 'cursor']],
		['checkbox.css', 'check-box', ['border-color', 'cursor']],
	];
	it.each(cases)(
		'%s: a guarded %s looks as it does with no guard, and a real lock still looks locked',
		(file, cls, props) => {
			const css = compoundOnly(read(file)); // winning() reads compound selectors only
			const plain: El = { classes: [cls] };
			const locked = { ...LOCKED, classes: [cls] };
			const guarded = { ...GUARDED, classes: [cls] };
			for (const prop of props) {
				expect(winning(css, prop, guarded), `${cls} ${prop} under the guard`).toBe(winning(css, prop, plain));
			}
			// The check can fail: a real lock is drawn differently.
			expect(
				props.some((prop) => winning(css, prop, locked) !== winning(css, prop, plain)),
				`${cls} locked`,
			).toBe(true);
		},
	);
});
