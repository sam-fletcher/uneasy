import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import SceneSetupForm from './SceneSetupForm.svelte';
import { hasClass, tagsOf, usesClass, declarations, styleOf } from './shared/cssTestKit';
import type { Asset, Player, SceneSetupDraft } from '#lib/api/index.js';

/*
 * The scene setup form, rendered through svelte/server (no jsdom). Pinned:
 *   - it is a help row, a scene idea, three groups, the situation and a button, under
 *     small headings, with no box or wash around any of them (only its controls and
 *     cards are boxed);
 *   - the focus player has one main button, greyed until a place, a time and a
 *     situation are given; a watcher's is drawn greyed too;
 *   - a watcher's form mirrors the focus player's draft, idea and situation included,
 *     and the idea's space only grows;
 *   - the opening scene offers no time chips;
 *   - the controls come from the shared recipes (the chip, the card).
 * What a render can't show (typing, the draft reaching a watcher's open page,
 * the scroll) belongs to the e2e spec (scenes.spec.ts).
 */

const SOURCE = readFileSync(join(__dirname, 'SceneSetupForm.svelte'), 'utf8');

const player = (id: number, display_name: string, seat_order: number) =>
	({ id, display_name, seat_order, token_color: null }) as unknown as Player;
const players = [player(1, 'ravi', 1), player(2, 'sol', 2)];

const asset = (id: number, name: string, asset_type: string, owner_id: number, is_main_character = false) =>
	({
		id,
		name,
		asset_type,
		owner_id,
		is_main_character,
		is_destroyed: false,
		is_leveraged: false,
		marginalia: [],
		secret_count: 0,
	}) as unknown as Asset;

const assets = [
	asset(1, 'Ravi Holdfast', 'holding', 1),
	asset(2, 'Sol Keep', 'holding', 2),
	asset(3, 'Ravi Main', 'peer', 1, true),
	asset(4, 'Captain Vell', 'peer', 1),
	asset(5, 'Brother Ansel', 'peer', 2),
];

function draw(over: Record<string, unknown> = {}): string {
	return render(SceneSetupForm, {
		props: {
			gameID: 1,
			assets,
			players,
			currentPlayerID: 1,
			onSceneStarted: () => {},
			...over,
		},
	}).body;
}

const draft = (over: Partial<SceneSetupDraft> = {}): SceneSetupDraft => ({
	player_id: 1,
	holding_id: null,
	custom_location: '',
	time_elapsed: '',
	time_note: '',
	present_peer_ids: [],
	idea: [],
	idea_asset: '',
	idea_asset_id: 0,
	idea_player_id: 0,
	idea_reroll: false,
	situation: '',
	...over,
});

/** Markup with Svelte's hydration comments out, so text and tags read as written. */
const bare = (html: string) => html.replace(/<!--[\s\S]*?-->/g, '');

/** The tags of one kind, whole. */
const tags = (html: string, tag: string) => html.match(new RegExp(`<${tag}\\b[^>]*>`, 'g')) ?? [];
const chipsIn = (html: string) => html.match(/<button[^>]*class="chip[^"]*"[^>]*>[^<]*(?:<!---->)?[^<]*/g) ?? [];

describe('the form', () => {
	it('asks its questions under small headings: the help row, the idea, then the choices, then the situation', () => {
		const html = draw();
		const labels = [...html.matchAll(/<h3 class="choices-header[^"]*">\s*([^<]*?)\s*<\/h3>/g)].map((m) => m[1]);
		expect(labels).toEqual(['Scene idea', 'Where', 'When', 'Who else is here', 'The situation']);
		// The help row comes first, above the idea; the main button is last.
		const at = (s: string) => html.indexOf(s);
		expect(at('How scenes work')).toBeLessThan(at('Scene idea'));
		expect(at('Who else is here')).toBeLessThan(at('The situation'));
		expect(at('The situation')).toBeLessThan(at('Begin Scene'));
	});

	it('draws the groups with no wrapper that could be a box', () => {
		const html = draw();
		expect(html).not.toContain('prompt-label');
		expect(html).not.toContain('custom-panel');
		// The old Prompt group is gone.
		expect(html).not.toContain('>Prompt<');
	});

	it('asks for the situation in a four-line field, capped at the narrative limit', () => {
		const html = draw();
		const field = html.match(/<textarea[^>]*>/)![0];
		expect(field).toContain('rows="4"');
		expect(field).toContain('placeholder="What is happening as the scene opens?"');
		expect(field).toContain('maxlength="1000"');
	});

	it('shows the help row to the focus player and to a watcher alike', () => {
		for (const readOnly of [false, true]) {
			const html = draw({ readOnly });
			expect(html).toContain('How scenes work');
			expect(html).not.toContain('How to set a good scene');
			// The row is the one control a watcher can operate: it is not disabled.
			const head = html.match(/<button[^>]*class="tap-row row-head"[^>]*>/)![0];
			expect(head).not.toContain('disabled');
		}
	});

	it('offers the six durations as chips, and none on the opening scene', () => {
		const labels = [...draw().matchAll(/class="chip compact[^"]*"[^>]*>(?:<!---->)?([^<]*)</g)].map((m) => m[1]);
		expect(labels).toEqual(['Moments later', 'Hours later', 'Days later', 'Weeks later', 'Flashback', 'Simultaneous']);

		const opening = draw({ isFirstScene: true });
		expect(opening).not.toContain('class="chip');
		// The note is then the only way to say when, and its label says so.
		expect(opening).toContain('aria-label="When the scene opens"');
		expect(opening).toContain('placeholder="At night? At the coronation?"');
	});

	it("lists the focus player's main character as always present, and offers every other live peer", () => {
		const html = draw();
		const who = html.slice(html.indexOf('Who else is here'));
		expect(who).toContain('Ravi Main');
		expect(who).toContain('Always present');
		expect(who).toContain('Captain Vell');
		expect(who).toContain('Brother Ansel');
	});

	it('says so when there is nothing to pick, in plain words', () => {
		const html = draw({ assets: [] });
		expect(html).toContain('No holdings yet — use a custom location below.');
		expect(html).toContain('No other peers in play yet.');
		expect(html).not.toContain('<em');
		expect(html).not.toContain('<i>');
	});
});

describe('as the focus player', () => {
	it('has one main button, greyed out until a place and a time are chosen', () => {
		const html = draw();
		const buttons = tags(html, 'button').filter((b) => b.includes('action-btn'));
		expect(buttons).toHaveLength(1);
		expect(buttons[0]).toContain('action-btn primary');
		expect(buttons[0]).toContain('disabled');
		expect(html).toContain('Begin Scene');
	});

	it('has live controls: nothing is disabled but the always-present card and the button', () => {
		const html = draw();
		for (const input of tags(html, 'input')) expect(input).not.toContain('disabled');
		for (const chip of chipsIn(html)) expect(chip).not.toContain('disabled');
	});
});

describe('as a watcher', () => {
	// Round 16: a copy draws the actor's button too, greyed out and inert.
	it('draws the button to begin the scene, greyed out', () => {
		const html = draw({ readOnly: true });
		expect(html).toMatch(/<button[^>]*disabled=""[^>]*>\s*Begin Scene/);
	});

	// Round 16: a copy is the focus player's own screen, drawn AS them. Its look and its
	// inertness are MainEventView's switch and copyGuard, so no control is natively
	// disabled for the watcher (the always-present card is locked on the focus player's
	// own screen too).
	it("has no control natively disabled: the fields, the chips and the cards are drawn as the focus player's own", () => {
		const html = draw({ readOnly: true });
		for (const input of tags(html, 'input')) expect(input).not.toContain('disabled');
		const chips = chipsIn(html);
		expect(chips).toHaveLength(6);
		for (const chip of chips) expect(chip).not.toContain('disabled');
		const boxes = tags(html, 'span').filter((s) => s.includes('role="checkbox"'));
		expect(boxes.length).toBeGreaterThan(0);
		// Only the always-present main character's box says it can't be pressed, as on the focus player's own screen.
		expect(boxes.filter((b) => b.includes('aria-disabled="true"'))).toHaveLength(1);
	});

	it("reads its button from the draft it shows, as the focus player's own does from their picks", () => {
		const ready = draft({ holding_id: 1, time_elapsed: 'days', situation: 'Rain on the roof.' });
		const copy = draw({ readOnly: true, draft: ready });
		expect(copy).toMatch(/<button[^>]*class="action-btn primary"[^>]*>\s*Begin Scene/);
		expect(copy).not.toMatch(/<button[^>]*disabled=""[^>]*>\s*Begin Scene/);
		// A place and a time are not enough: the situation is required too.
		expect(draw({ readOnly: true, draft: draft({ holding_id: 1, time_elapsed: 'days' }) })).toMatch(
			/<button[^>]*disabled=""[^>]*>\s*Begin Scene/,
		);
		expect(draw({ readOnly: true, draft: draft({ situation: 'Rain.' }) })).toMatch(
			/<button[^>]*disabled=""[^>]*>\s*Begin Scene/,
		);
	});

	it('sees the situation as it is typed, with the grey frame once it holds text', () => {
		const html = draw({ readOnly: true, draft: draft({ situation: 'Rain on the roof.' }) });
		expect(html).toMatch(/<textarea[^>]*class="[^"]*theirs/);
		expect(html).toContain('Rain on the roof.</textarea>');
		expect(draw({ readOnly: true, draft: draft() })).not.toMatch(/<textarea[^>]*class="[^"]*theirs/);
	});

	describe('the scene idea', () => {
		it('is the one in the draft, and absent when the draft has none', () => {
			const text = 'Set a scene of your character reacting to the rumor: “the queen is ill”';
			const html = draw({ readOnly: true, draft: draft({ idea: [text] }) });
			expect(html).toContain('>Scene idea<');
			expect(html).toContain(text);
			for (const none of [null, draft()]) {
				expect(draw({ readOnly: true, draft: none })).not.toContain('Scene idea');
			}
		});

		it("is plural, with a paragraph each, for Row 1's two", () => {
			const html = bare(draw({ readOnly: true, draft: draft({ idea: ['First idea.', 'Second idea.'] }) }));
			expect(html).toContain('>Scene ideas<');
			expect(html).toMatch(/<p[^>]*>First idea\.<\/p>/);
			expect(html).toMatch(/<p[^>]*>Second idea\.<\/p>/);
		});

		it('puts an "or" between the two ideas, and nowhere else', () => {
			const two = bare(draw({ readOnly: true, draft: draft({ idea: ['First idea.', 'Second idea.'] }) }));
			// Order in the markup: first idea, "or", second idea; exactly one "or".
			expect(two).toMatch(/First idea\.<\/p>\s*<p class="idea-or[^"]*">or<\/p>\s*<p[^>]*>Second idea\.<\/p>/);
			expect(two.match(/class="idea-or[ "]/g)).toHaveLength(1);
			// One idea (every other row), or none, has no "or".
			for (const idea of [['Only idea.'], []]) {
				expect(bare(draw({ readOnly: true, draft: draft({ idea }) }))).not.toContain('idea-or');
			}
		});

		it("draws an asset's name in italics, and nothing else", () => {
			const html = bare(
				draw({
					readOnly: true,
					draft: draft({
						idea: ['Set a scene that shows why Ser Ott is said to be “loyal”.'],
						idea_asset: 'Ser Ott',
					}),
				}),
			);
			expect(html).toMatch(/shows why <em class="asset-name[^"]*">Ser Ott<\/em> is said to be/);
			expect(html.match(/<em\b/g)).toHaveLength(1);
		});

		it("draws a plan idea's preparer in their colour, and the possessive outside it", () => {
			// The focus player's idea arrives by fetch after mount, so a render can only check
			// the copy; both draw through the same markup.
			const idea = ["Set a scene where ravi's rival readies a long-laid scheme for sol's Make War."];
			const html = bare(draw({ readOnly: true, draft: draft({ idea, idea_player_id: 2 }) }));
			expect(html).toMatch(/for <span class="player-name[^"]*"[^>]*>sol<\/span>'s Make War\./);
			expect(html.match(/class="player-name/g)).toHaveLength(1);
		});

		it("names no one when the idea says 'your' (the focus player's own plan)", () => {
			const html = bare(draw({ readOnly: true, draft: draft({ idea: ['Set a scene that readies your Make War.'] }) }));
			expect(html).not.toContain('player-name');
		});

		it('keeps a newline inside one paragraph, and two identical paragraphs as two', () => {
			const html = bare(draw({ readOnly: true, draft: draft({ idea: ['a\nb', 'a\nb'] }) }));
			expect(html.match(/<p[^>]*>a\nb<\/p>/g)).toHaveLength(2);
		});

		it('draws the reroll button only when the focus player has one', () => {
			const withButton = draw({ readOnly: true, draft: draft({ idea: ['An idea.'], idea_reroll: true }) });
			expect(withButton).toContain('aria-label="Another scene idea"');
			const without = draw({ readOnly: true, draft: draft({ idea: ['An idea.'], idea_reroll: false }) });
			expect(without).not.toContain('Another scene idea');
		});
	});

	it("sees the focus player's draft: the chip, the holding and the peer they picked", () => {
		const html = draw({
			readOnly: true,
			draft: draft({ holding_id: 1, time_elapsed: 'days', present_peer_ids: [4] }),
		});
		const pressed = (label: string) =>
			html.match(new RegExp(`aria-pressed="(true|false)"[^>]*>(?:<!---->)?${label}<`))?.[1];
		expect(pressed('Days later')).toBe('true');
		expect(pressed('Hours later')).toBe('false');

		// The cards, in the order they are drawn: two holdings, then the main
		// character (always checked), then the peers.
		// A card's box is named by the card.
		const checked = (name: string) =>
			tags(html, 'span')
				.find((s) => s.includes('role="checkbox"') && s.includes(`aria-label="${name}"`))
				?.match(/aria-checked="(true|false)"/)?.[1];
		expect(checked('Ravi Holdfast')).toBe('true');
		expect(checked('Sol Keep')).toBe('false');
		expect(checked('Captain Vell')).toBe('true');
		expect(checked('Brother Ansel')).toBe('false');
	});

	it('sees a place or a time the focus player typed', () => {
		const html = draw({
			readOnly: true,
			draft: draft({ custom_location: 'The Orangery', time_note: 'Past midnight' }),
		});
		expect(html).toMatch(/placeholder="Another location" value="The Orangery"/);
		expect(html).toMatch(/placeholder="Another time" value="Past midnight"/);
	});

	it('starts blank for a late joiner who has seen no draft', () => {
		const html = draw({ readOnly: true, draft: null });
		expect(html).toMatch(/placeholder="Another location" value=""/);
		expect(html).not.toContain('chip compact selected');
	});
});

describe('the stylesheet', () => {
	const css = styleOf(SOURCE);
	const decls = declarations(css);
	const props = (selector: string) => decls.filter((d) => d.selector === selector).map((d) => d.prop);

	it('gives the idea and the groups no box, no fill and no wash', () => {
		for (const sel of ['.idea', '.idea-stack', '.idea-group', '.group', '.scene-setup', '.cards', '.chips', '.hint']) {
			const p = props(sel);
			for (const banned of [
				'background',
				'background-color',
				'border',
				'border-left',
				'border-radius',
				'box-shadow',
				'opacity',
			]) {
				expect(p, `${sel} must not set ${banned}`).not.toContain(banned);
			}
		}
		// The retired wash and the warm panel border, by name.
		expect(css).not.toContain('--color-surface-active');
		expect(css).not.toContain('--color-border-warm');
		expect(css).not.toContain('--color-surface-sunken');
	});

	it('does not fade or restyle the form for a watcher', () => {
		// A watcher's copy is grey and inert through MainEventView's wrapper, not this file's styles.
		expect(css).not.toContain('.readonly');
		expect(css).not.toContain('opacity');
		expect(usesClass(SOURCE, 'readonly')).toBe(false);
	});

	it('draws a field as a control: 16px type, 44px tall, the control border, the raised fill', () => {
		const field = decls.filter((d) => d.selector === "input[type='text']");
		const value = (prop: string) => field.find((d) => d.prop === prop)?.value;
		expect(value('font-size')).toBe('var(--text-body)');
		expect(value('min-height')).toBe('var(--size-tap)');
		expect(value('border')).toBe('1px solid var(--color-border-control)');
		expect(value('border-radius')).toBe('var(--radius-control)');
		expect(value('background')).toBe('var(--color-surface)');
	});

	it('takes the step sub-heading for its groups and restyles it nowhere', () => {
		// Prompt, Where, When and Who else are the step sub-heading (12px deep-gold
		// capitals, planPanel.css's .choices-header). A rule of this file's own for
		// the heading, or the old secondary .label, is how it would drift from a plan's.
		expect(SOURCE).toContain("import '#lib/components/plans/planPanel.css'");
		expect(decls.filter((d) => /\.(label|choices-header)\b/.test(d.selector))).toEqual([]);
		expect(tagsOf(SOURCE).filter((tag) => tag.name === 'h3' && hasClass(tag, 'label'))).toEqual([]);
	});

	it('draws the idea as step text', () => {
		const idea = decls.filter((d) => d.selector === '.idea');
		const value = (prop: string) => idea.find((d) => d.prop === prop)?.value;
		expect(value('font-size')).toBe('var(--text-body)');
		expect(value('color')).toBe('var(--color-text)');
	});

	it('draws the "or" as a small, secondary, italic, centred line, and leaves the ideas left-aligned', () => {
		const rule = decls.filter((d) => d.selector === '.idea .idea-or');
		const value = (prop: string) => rule.find((d) => d.prop === prop)?.value;
		expect(value('font-size')).toBe('var(--text-small)');
		expect(value('color')).toBe('var(--color-text-secondary)');
		expect(value('font-style')).toBe('italic');
		expect(value('text-align')).toBe('center');
		expect(props('.idea p')).not.toContain('text-align');
	});

	it("centres the reroll button on the idea's first line, pinned to the idea's row, not the heading's", () => {
		// A line is 1.5 body-heights, so its centre is 0.75 down; the 44px button's centre goes there.
		// The rule is what holds it, so it is pinned here as declarations, not measured.
		const rule = decls.filter((d) => d.selector === '.idea-reroll');
		const value = (prop: string) => rule.find((d) => d.prop === prop)?.value;
		expect(value('grid-row')).toBe('2');
		expect(value('grid-column')).toBe('2');
		expect(value('align-self')).toBe('start');
		expect(value('position')).toBe('relative');
		expect(value('top')).toBe('calc(0.75 * var(--text-body) - var(--size-tap) / 2)');
		const idea = decls.filter((d) => d.selector === '.idea');
		expect(idea.find((d) => d.prop === 'line-height')?.value).toBe('1.5');
		expect(idea.find((d) => d.prop === 'font-size')?.value).toBe('var(--text-body)');
	});

	it("keeps the idea's space: every idea shown shares one cell, and the hidden ones still take room", () => {
		// The cell grows to the longest idea and never shrinks, because a ghost is
		// hidden with `visibility`, which keeps its box, never `display: none`.
		expect(decls).toContainEqual({ selector: '.idea', prop: 'grid-area', value: '1 / 1' });
		expect(decls).toContainEqual({ selector: '.idea.ghost', prop: 'visibility', value: 'hidden' });
		expect(props('.idea.ghost')).not.toContain('display');
	});

	it('draws the situation as a control: 16px type, the control border, the raised fill', () => {
		const field = decls.filter((d) => d.selector === 'textarea');
		const value = (prop: string) => field.find((d) => d.prop === prop)?.value;
		expect(value('font-size')).toBe('var(--text-body)');
		expect(value('border')).toBe('1px solid var(--color-border-control)');
		expect(value('border-radius')).toBe('var(--radius-control)');
		expect(value('background')).toBe('var(--color-surface)');
	});

	it('keeps the groups apart by the step gap, and a heading closer to what it heads', () => {
		expect(decls).toContainEqual({ selector: '.scene-setup', prop: 'gap', value: 'var(--space-4)' });
		expect(decls).toContainEqual({ selector: '.group', prop: 'gap', value: 'var(--space-2)' });
	});

	it('lets the page scroll the form, not the form itself', () => {
		expect(props('.scene-setup')).not.toContain('overflow-y');
		expect(props('.scene-setup')).not.toContain('overflow');
		expect(decls).toContainEqual({ selector: '.scene-setup', prop: 'flex-shrink', value: '0' });
	});

	it('has no width query of its own: the chips wrap by themselves', () => {
		expect(css).not.toContain('@container');
		expect(css).not.toContain('@media');
	});

	it('writes no colour literal', () => {
		expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
		expect(css).not.toMatch(/\brgba?\(/);
	});
});
