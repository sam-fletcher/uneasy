import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { render } from 'svelte/server';
import type { Component } from 'svelte';
import SeekPrepForm from './seek/PrepForm.svelte';
import PropagandaPrepForm from './propaganda/PrepForm.svelte';
import RumorsPrepForm from './rumors/PrepForm.svelte';
import HistoriesPrepForm from './histories/PrepForm.svelte';
import CourtiersPrepForm from './courtiers/PrepForm.svelte';
import IntroductionsPrepForm from './introductions/PrepForm.svelte';
import DecreePrepForm from './decree/PrepForm.svelte';
import DemandPrepForm from './demand/PrepForm.svelte';
import DuelPrepForm from './duel/PrepForm.svelte';
import WarPrepForm from './war/PrepForm.svelte';
import LiaisePrepForm from './liaise/PrepForm.svelte';
import FestivityPrepForm from './festivity/PrepForm.svelte';
import MainCharacterNote from './shared/MainCharacterNote.svelte';
import { screenContext } from '#lib/plans/screenPlayerContext.js';
import { namesUnwrapped } from '#lib/testing/html.js';
import { readsAsYou, screenCopyOf } from '#lib/plans/copyContext.js';
import { viewerOf } from './types';
import type { PlanContext } from './types';
import { prepCtx } from './prepCopyKit';
import { textOf } from './standInFixture';

// Round 16: every player sees one screen, in every phase. A watcher's view of a plan's preparation
// form is a copy of the preparer's own screen, drawn AS the preparer (PlanPanel's screenCopyOf and
// copyContext). So for EACH form: set the copy beside the preparer's own screen and the only
// differences are the greyed look, controls that do nothing, and what the viewer may not see.
// The look is app.css (`[data-watching]`) and the inertness is copyGuard, neither of which the
// markup carries, so what a server render can differ in is a native `disabled`, `aria-disabled`,
// `tabindex` and the `theirs` class of a pick someone else made. Those are stripped; what is left
// must be identical, and so is every name and word.
//
// svelte/server does not run $effect, so the picks a watcher's form copies from the draft are not
// in these renders (the browser check covers them); what is pinned is each form's list, words and
// structure for each viewer.

const ALICE = 1; // the preparer
const BOB = 2;
const CAROL = 3;

const PLAYERS = [
	{ id: ALICE, display_name: 'alice' },
	{ id: BOB, display_name: 'bob' },
	{ id: CAROL, display_name: 'carol' },
];
const note = (id: number) => ({ id, text: 'a note', is_torn: false });
/** `notes` intact notes in three slots: one note leaves it at risk, one break could destroy it
 *  (isNeedlesslyAtRisk). Alice's is at risk and the others' are not, so the red says whose screen
 *  the cards are drawn on. */
const peer = (id: number, owner_id: number, name: string, notes: number, extra: object = {}) => ({
	id,
	name,
	owner_id,
	asset_type: 'peer',
	is_destroyed: false,
	is_main_character: false,
	is_leveraged: false,
	secret_count: 0,
	marginalia: Array.from({ length: notes }, (_, i) => note(id * 10 + i)),
	...extra,
});
const ASSETS = [
	peer(10, ALICE, 'Mara', 1, { is_main_character: true }),
	peer(11, BOB, 'Tibor', 3),
	peer(12, CAROL, 'Ines', 3),
];
const PLANS = [
	{ id: 20, plan_type: 'seek_answers', preparer_id: BOB, status: 'pending', row_number: 5 },
	{ id: 21, plan_type: 'spread_propaganda', preparer_id: CAROL, status: 'pending', row_number: 6 },
];

const FORMS: Array<[string, Component<{ ctx: PlanContext }>]> = [
	['Seek Answers', SeekPrepForm],
	['Spread Propaganda', PropagandaPrepForm],
	['Spread Rumors', RumorsPrepForm],
	['Chronicle Histories', HistoriesPrepForm],
	['Exchange Courtiers', CourtiersPrepForm],
	['Make Introductions', IntroductionsPrepForm],
	['Propose Decree', DecreePrepForm],
	['Make Demands', DemandPrepForm],
	['Propose Duel', DuelPrepForm],
	['Make War', WarPrepForm],
	['Clandestinely Liaise', LiaisePrepForm],
	['Host Festivity', FestivityPrepForm],
];

/** The preparer's own screen, or a watcher's copy of it, with the screen player published the way
 *  PlanPanel does (a getter of `ctx.currentPlayerID`: its at-risk red follows it). */
function draw(
	Form: Component<{ ctx: PlanContext }>,
	viewer: number,
	wrap: (c: PlanContext) => PlanContext = (c) => c,
): string {
	const ctx = wrap(
		prepCtx({
			viewer,
			focus: ALICE,
			players: PLAYERS,
			assets: ASSETS,
			plans: PLANS,
			prepDraft: { notes: 'x' },
		}),
	);
	return render(Form, {
		props: { ctx },
		context: screenContext(ctx.currentPlayerID, ctx.copy),
	}).body;
}

/** The same context, but reading who the viewer is by identity throws: a form that branches on
 *  `isFocusPlayer`, `viewerID` or `focusPlayerID` while it renders fails loudly. (That is how the
 *  at-risk red, the main-character line and the finale notice came out wrong in a copy.) */
function withoutIdentity(ctx: PlanContext): PlanContext {
	const banned = new Set<PropertyKey>(['isFocusPlayer', 'viewerID', 'focusPlayerID']);
	return new Proxy(ctx, {
		get(target, key, receiver) {
			if (banned.has(key))
				throw new Error(`a prep form read ctx.${String(key)}: a copy is drawn from currentPlayerID and readOnly alone`);
			return Reflect.get(target, key, receiver);
		},
	});
}

/** What a copy may differ in, taken out of both sides: native disabled and the markers copyGuard
 *  sets, the look of a pick (gold `selected` for the preparer's own, grey `theirs` for a pick
 *  someone else made; `aria-pressed` still says which are picked), the ids Svelte numbers per render, and
 *  comments. */
function normalise(html: string): string {
	return html
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/ disabled(="[^"]*")?/g, '')
		.replace(/ aria-disabled="[^"]*"/g, '')
		.replace(/ tabindex="-?\d+"/g, '')
		.replace(/ data-copy-inert/g, '')
		.replace(/\b(id|for|aria-describedby|aria-labelledby)="[^"]*"/g, '$1=""')
		.replace(/\b(theirs|selected)\b ?/g, '')
		.replace(/class="([^"]*?) *"/g, 'class="$1"')
		.replace(/\s+/g, ' ')
		.trim();
}

/** Spread Rumors alone says something a copy may not: the rumor's text is never sent to a watcher,
 *  so a copy draws a line where the text box is (hidden information, R16Hidden). Take that one
 *  place out of both sides and the rest must still match. */
function withoutRumorText(html: string): string {
	return (
		html
			.replace(/<!--[\s\S]*?-->/g, '')
			// The preparer's box comes wrapped in the field that carries the "Laws, rumors and tones" link.
			.replace(
				/<div class="record-field[^"]*">\s*<label class="form-label[^"]*">\s*Rumor\s*<textarea[\s\S]*?<\/label>\s*<div class="record-line[^"]*">\s*<\/div>\s*<\/div>/g,
				'',
			)
			.replace(/<p class="form-hint[^"]*">[\s\S]*?<\/p>/g, '')
	);
}

/** Per form, each line that says whose something is: the preparer's words, then a copy's. */
const FACTS: Record<string, [string, string][]> = {
	'Clandestinely Liaise': [
		['Your meeting peer', "alice's meeting peer"],
		['you and your partner each reveal', 'alice and their partner each reveal'],
	],
};

describe('a watcher’s copy of each preparation form is the preparer’s own screen', () => {
	describe.each(FORMS)('%s', (name, Form) => {
		const own = draw(Form, ALICE);
		const fix = name === 'Spread Rumors' ? withoutRumorText : (h: string) => h;

		// What a copy says instead of "you" and "your" (design principle 10): the lines that say whose
		// something is name the preparer, and everything else is the same markup.
		const facts = FACTS[name] ?? [];
		const named = (h: string) =>
			facts.reduce((s, [mine, theirs]) => s.replaceAll(mine, theirs), namesUnwrapped(normalise(h)));

		it.each([
			['bob', BOB],
			['carol', CAROL],
		])('draws the preparer’s markup for %s, naming them where it says whose', (_, viewer) => {
			expect(namesUnwrapped(normalise(fix(draw(Form, viewer))))).toBe(named(fix(own)));
		});

		it('says nothing in a watcher’s words beyond those lines', () => {
			const copy = facts.reduce(
				(s, [, theirs]) => s.replaceAll(theirs, ''),
				namesUnwrapped(normalise(draw(Form, CAROL))),
			);
			expect(copy.replace(/<[^>]+>/g, ' ')).not.toMatch(/\balice['’]s\b|\balice has\b/);
		});
	});

	it('draws a real form: the lists and words the comparison covers are there', () => {
		// Guards the test itself: a form that rendered nothing would be "identical" to itself.
		expect(namesUnwrapped(normalise(draw(LiaisePrepForm, CAROL)))).toContain("alice's meeting peer");
		expect(draw(DuelPrepForm, CAROL)).toContain('Challenger');
		expect(draw(CourtiersPrepForm, CAROL)).toContain('Target player');
	});
});

describe('Spread Rumors: what a copy may not show', () => {
	it('puts a line where the rumor’s text box is, and no text box', () => {
		const copy = draw(RumorsPrepForm, CAROL);
		expect(copy).not.toContain('<textarea');
		expect(copy).toContain('alice');
		expect(copy).toContain('is preparing the rumor.');
		expect(draw(RumorsPrepForm, ALICE)).toContain('<textarea');
	});
});

describe('a copy is drawn from the screen player and readOnly alone', () => {
	it.each(FORMS)('%s: no read of isFocusPlayer, viewerID or focusPlayerID while it renders', (_, Form) => {
		for (const viewer of [ALICE, BOB, CAROL]) expect(() => draw(Form, viewer, withoutIdentity)).not.toThrow();
	});

	it('the probe bites: a form that read one of them would throw', () => {
		// Guards the test itself: the proxy must refuse a read, or the test above passes for nothing.
		expect(() => withoutIdentity(prepCtx({ viewer: BOB, focus: ALICE, players: PLAYERS })).isFocusPlayer).toThrow(
			/isFocusPlayer/,
		);
	});

	it.each(FORMS)('%s: nothing a viewer types into is natively disabled in a copy', (_, Form) => {
		// The copy is still through copyGuard, not `disabled` (which would grey a pick's own look and
		// make a text box unfocusable for selecting). A submit button is natively disabled in a server
		// render whatever the viewer (no local state yet), so only the fields are checked here.
		const copy = draw(Form, CAROL);
		expect(copy).not.toMatch(/<(fieldset|textarea|input|select)\b[^>]*\bdisabled\b/);
	});
});

describe('the bugs one-off patches fixed, by construction', () => {
	it('the at-risk red follows the preparer in a copy (#247)', () => {
		// alice's one-note peer is at risk on her own screen; in carol's copy it is alice's screen, so
		// it is red there too (and nobody else's peers are drawn in it).
		const red = (h: string) => h.match(/\bat-risk\b/g)?.length ?? 0;
		const own = draw(LiaisePrepForm, ALICE);
		expect(red(own)).toBeGreaterThan(0);
		expect(red(draw(LiaisePrepForm, CAROL))).toBe(red(own));
		expect(red(draw(LiaisePrepForm, BOB))).toBe(red(own));
	});

	it('a copy’s cards are not drawn disabled: the preparer’s own look, the at-risk red, stands', () => {
		// `.card.disabled .count` greys a card's count over its red. A copy is inert through copyGuard,
		// so its cards carry no `disabled`, and the red the preparer sees is the red the copy shows.
		const disabledCard = /class="card[^"]*\bdisabled\b/;
		expect(draw(LiaisePrepForm, ALICE)).not.toMatch(disabledCard);
		expect(draw(LiaisePrepForm, CAROL)).not.toMatch(disabledCard);
		expect(draw(CourtiersPrepForm, CAROL)).not.toMatch(disabledCard);
	});

	it('the main-character line says "your" to the preparer and names them in a copy', () => {
		const mara = ASSETS[0];
		const lineFor = (viewer: number) => {
			const ctx = prepCtx({ viewer, focus: ALICE, players: PLAYERS, assets: ASSETS });
			return textOf(
				render(MainCharacterNote, {
					context: screenContext(ctx.currentPlayerID, ctx.copy),
					props: { asset: mara, players: PLAYERS as never },
				}).body,
			);
		};
		expect(lineFor(ALICE)).toContain('is your main character: you');
		expect(lineFor(CAROL)).toContain(`is alice's main character: they`);
		expect(lineFor(CAROL)).not.toMatch(/\byou/);
	});

	it('Exchange Courtiers hands the note its screen player: ctx.currentPlayerID, not a prep-only id', () => {
		// Pin: the target peer is set by an effect from the draft, so a render never draws the note.
		const src = readFileSync(join(__dirname, 'courtiers/PrepForm.svelte'), 'utf8');
		expect(src).toContain('<MainCharacterNote asset={targetPeer} {players} />');
		expect(src).not.toMatch(/focusPlayerID/);
	});

	it('the Explosive Finale notice and the reasons name the preparer in a copy of their screen', () => {
		const copy = prepCtx({ viewer: CAROL, focus: ALICE, players: PLAYERS });
		expect(readsAsYou(copy, ALICE)).toBe(false);
		expect(readsAsYou(prepCtx({ viewer: ALICE, focus: ALICE, players: PLAYERS }), ALICE)).toBe(true);
		// Pin: the finale notice and the ineligible reasons sit behind PlanPanel's client-loaded
		// eligibility, which a server render never draws. They read `readsAsYou`, never `isFocusPlayer`.
		const panel = readFileSync(join(__dirname, '..', 'PlanPanel.svelte'), 'utf8');
		expect(panel).toContain('const saysYou = $derived(readsAsYou(ctx, subjectID));');
		expect(panel).toContain(
			'This will be {#if saysYou}your{:else}<PlayerName {players} id={subjectID} possessive />{/if}',
		);
		expect(panel).toContain('isYou: saysYou');
		expect(panel).not.toMatch(/isFocusPlayer \? 'your'/);
	});
});

describe('a copy is drawn as the preparer, with the real viewer kept', () => {
	it.each([
		['bob', BOB],
		['carol', CAROL],
	])('for %s: currentPlayerID is the preparer, viewerID is the viewer', (_, viewer) => {
		const ctx = prepCtx({ viewer, focus: ALICE, players: PLAYERS });
		expect(ctx.currentPlayerID).toBe(ALICE);
		expect(viewerOf(ctx)).toBe(viewer);
		expect(ctx.copy).toBe(true);
		expect(ctx.readOnly).toBe(true);
	});

	it('the preparer’s own screen is not a copy', () => {
		const ctx = prepCtx({ viewer: ALICE, focus: ALICE, players: PLAYERS });
		expect(ctx.currentPlayerID).toBe(ALICE);
		expect(ctx.copy ?? false).toBe(false);
		expect(ctx.readOnly).toBe(false);
	});

	it('PlanPanel draws a non-preparer’s preparation as the preparer, whatever the heading says', () => {
		expect(
			screenCopyOf({
				resolving: false,
				heading: { watching: false, copyOf: null },
				isFocusPlayer: false,
				focusPlayerID: ALICE,
			}),
		).toBe(ALICE);
	});
});

// SOURCE PINS. A server render runs no `$effect`, no event handler and no `onMount`, so what a
// form does with the draft, when it emits and when it submits cannot be observed here, and a
// preparer's own form cannot be given local state. The browser half is e2e prep_copy.spec.ts, for
// Exchange Courtiers only (one form, not twelve). These pins stay for the other eleven, and only
// for those three behaviours; everything a render can see is tested above.
describe('a watcher never emits a draft or submits (source pins: effects and handlers do not run in svelte/server)', () => {
	const forms = readdirSync(__dirname, { withFileTypes: true })
		.filter((d) => d.isDirectory() && readdirSync(join(__dirname, d.name)).includes('PrepForm.svelte'))
		.map((d) => d.name);
	const src = (dir: string) => readFileSync(join(__dirname, dir, 'PrepForm.svelte'), 'utf8');

	it('finds all twelve forms', () => {
		expect(forms).toHaveLength(FORMS.length);
	});

	it.each(forms)('%s: submit, the draft relay and the controls are guarded from the real viewer', (dir) => {
		const s = src(dir);
		// Pin: the submit handler is not run in a render. A copy's button is inert (copyGuard); this
		// is the belt over it.
		expect(s).toContain('if (readOnly || prepBusy) return;');
		// Pin: effects are not run in a render. Only the preparer emits: the draft effect returns
		// before it sets its timer.
		expect(s).toMatch(/\$effect\(\(\) => \{\s*if \(readOnly\) return;[\s\S]*?ctx\.emitPrepDraft\(/);
		// Pin: same. A watcher's form reads the broadcast draft.
		expect(s).toMatch(/\$effect\([^]*?if \(!?readOnly\)[^]*?prepDraft\??\./);
		// Pin: a handler or effect reading identity is invisible to the render probe above (which
		// catches every read the markup makes). No native disabled on the submit button stands in
		// for the guard either: it is disabled in a server render whatever the viewer.
		expect(s).not.toMatch(/isFocusPlayer|focusPlayerID|viewerID/);
		expect(s).not.toMatch(/disabled=\{readOnly/);
	});

	it('PlanPanel’s emit is the second guard: it refuses unless the viewer is the focus player', () => {
		// Pin: a function a render never calls.
		const panel = readFileSync(join(__dirname, '..', 'PlanPanel.svelte'), 'utf8');
		expect(panel).toMatch(
			/function emitPrepDraft\(prep[^)]*\) \{[\s\S]*?if \(!isFocusPlayer \|\| !selectedPlanType\) return;/,
		);
	});
});
