import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRawSnippet } from 'svelte';
import { render } from 'svelte/server';
import Chip from './Chip.svelte';
import OptionCard from './OptionCard.svelte';
import AssetCardSelectable from '../AssetCardSelectable.svelte';
import { compoundOnly, stripComments, winning, type El } from './cssTestKit';
import type { Asset } from '#lib/api/index.js';

/*
 * "Someone else's pick" (DECISIONS, 2026-11-29): a pick the viewer didn't make
 * wears the selected frame in the secondary text colour, never bright gold. The
 * shared states are pinned here, on the chip, the option card and the asset
 * card: the markup says which class the element carries, and the stylesheet is
 * read through the cascade (winning) so the answer is what the element renders.
 */

const label = () => createRawSnippet(() => ({ render: () => '<span>Days later</span>' }));
const chipHtml = (props: Record<string, unknown>) => render(Chip, { props: { children: label(), ...props } }).body;
const classOf = (html: string) => html.match(/class="([^"]*)"/)?.[1] ?? '';

const chipCss = stripComments(readFileSync(join(__dirname, 'chip.css'), 'utf8'));
const optionCss = stripComments(readFileSync(join(__dirname, 'optionCard.css'), 'utf8'));
const cardSource = readFileSync(join(__dirname, '..', 'AssetCardSelectable.svelte'), 'utf8');
const cardCss = (() => {
	const m = cardSource.match(/<style>([\s\S]*?)<\/style>/);
	return stripComments(m ? m[1] : '');
})();
const cardRules = compoundOnly(cardCss);

const GOLD = 'var(--color-you)';
const GREY = 'var(--color-theirs)';

describe("Chip: someone else's pick", () => {
	it('a pick the viewer made carries selected, and not theirs', () => {
		const cls = classOf(chipHtml({ selected: true }));
		expect(cls).toMatch(/\bselected\b/);
		expect(cls).not.toMatch(/\btheirs\b/);
	});

	it('a pick the viewer did not make carries theirs, never selected, and still says it is picked', () => {
		const html = chipHtml({ selected: true, theirs: true });
		const cls = classOf(html);
		expect(cls).toMatch(/\btheirs\b/);
		expect(cls).not.toMatch(/\bselected\b/);
		expect(html).toContain('aria-pressed="true"');
	});

	it('an unpicked chip carries neither', () => {
		const cls = classOf(chipHtml({ selected: false, theirs: true }));
		expect(cls).not.toMatch(/\b(selected|theirs)\b/);
	});

	it('theirs draws the secondary text colour in the border, the inset pixel and the words, disabled or not', () => {
		for (const pseudos of [[], ['disabled']]) {
			const el: El = { classes: ['chip', 'theirs'], pseudos };
			expect(winning(chipCss, 'border-color', el), `border, ${pseudos}`).toBe(GREY);
			expect(winning(chipCss, 'box-shadow', el), `inset, ${pseudos}`).toBe(`inset 0 0 0 1px ${GREY}`);
			expect(winning(chipCss, 'color', el), `words, ${pseudos}`).toBe(GREY);
		}
	});

	it('theirs never resolves to bright gold, and the selected chip still does', () => {
		const el: El = { classes: ['chip', 'theirs'], pseudos: ['disabled'] };
		for (const prop of ['border-color', 'box-shadow', 'color']) {
			expect(winning(chipCss, prop, el), prop).not.toContain('--color-you');
		}
		expect(winning(chipCss, 'border-color', { classes: ['chip', 'selected'] })).toBe(GOLD);
		expect(winning(chipCss, 'border-color', { classes: ['chip', 'selected'], pseudos: ['disabled'] })).toBe(GOLD);
	});
});

describe("OptionCard: someone else's pick", () => {
	const optHtml = (props: Record<string, unknown>) =>
		render(OptionCard, { props: { title: 'Break an asset', ...props } }).body;

	it("carries theirs, not selected, when the pick is not the viewer's", () => {
		const cls = classOf(optHtml({ selected: true, theirs: true }));
		expect(cls).toMatch(/\btheirs\b/);
		expect(cls).not.toMatch(/\bselected\b/);
		expect(optHtml({ selected: true, theirs: true })).toContain('aria-pressed="true"');
	});

	it('draws the grey frame, disabled or not, and never the gold one', () => {
		for (const pseudos of [[], ['disabled']]) {
			const el: El = { classes: ['option-card', 'theirs'], pseudos };
			expect(winning(optionCss, 'border-color', el), `${pseudos}`).toBe(GREY);
			expect(winning(optionCss, 'box-shadow', el), `${pseudos}`).toBe(`inset 0 0 0 1px ${GREY}`);
		}
	});
});

const asset = (over: Partial<Asset> = {}): Asset =>
	({
		id: 7,
		name: 'Captain Vell',
		asset_type: 'peer',
		owner_id: 1,
		owner_name: 'ravi',
		is_main_character: false,
		is_destroyed: false,
		is_leveraged: false,
		marginalia: [],
		secret_count: 0,
		...over,
	}) as unknown as Asset;

const cardHtml = (props: Record<string, unknown>) =>
	render(AssetCardSelectable, { props: { asset: asset(), ownerColor: '#ffffff', ...props } }).body;

describe("AssetCardSelectable: someone else's pick", () => {
	it('a card the viewer picked carries selected, not theirs', () => {
		const html = cardHtml({ selectable: true, selected: true });
		const cls = classOf(html);
		expect(cls).toMatch(/\bselected\b/);
		expect(cls).not.toMatch(/\btheirs\b/);
		expect(html).toContain('aria-checked="true"');
	});

	it('a card picked by someone else carries theirs, not selected, and still shows its tick', () => {
		const html = cardHtml({ selectable: true, selected: true, theirs: true, disabled: true });
		const cls = classOf(html);
		expect(cls).toMatch(/\btheirs\b/);
		expect(cls).not.toMatch(/\bselected\b/);
		expect(html).toContain('aria-checked="true"');
		expect(html).toMatch(
			/class="[^"]*check-box[^"]*"[^>]*aria-checked="true"|aria-checked="true"[^>]*class="[^"]*check-box/,
		);
	});

	it('an unpicked card carries neither', () => {
		const cls = classOf(cardHtml({ selectable: true, selected: false, theirs: true, disabled: true }));
		expect(cls).not.toMatch(/\b(selected|theirs)\b/);
	});

	it('theirs draws the grey frame even on a disabled card, which the cascade would otherwise grey', () => {
		for (const classes of [
			['card', 'theirs'],
			['card', 'disabled', 'theirs'],
		]) {
			const el: El = { classes };
			expect(winning(cardRules, 'border-color', el), classes.join('.')).toBe(GREY);
			expect(winning(cardRules, 'box-shadow', el), classes.join('.')).toBe(`inset 0 0 0 1px ${GREY}`);
		}
		expect(winning(cardRules, 'border-color', { classes: ['card', 'selected'] })).toBe(GOLD);
	});

	it('its tick is grey too: the box carries theirs, and checkbox.css draws a theirs box in the secondary colour', () => {
		const boxRules = compoundOnly(stripComments(readFileSync(join(__dirname, 'checkbox.css'), 'utf8')));
		const box: El = { classes: ['check-box', 'theirs'], attrs: { 'aria-checked': 'true' } };
		expect(winning(boxRules, 'border-color', box)).toBe(GREY);
		expect(winning(boxRules, 'box-shadow', box)).toBe(`inset 0 0 0 1px ${GREY}`);
		expect(winning(boxRules, 'color', box)).toBe(GREY);
		// The card passes the class to its box span, and only for someone else's pick.
		expect(cardSource).toContain("class={['select-tap check-box', { theirs: selected && theirs }]}");
		expect(cardSource).not.toMatch(/\.card\.theirs \.check-box/);
	});
});

describe("OptionCard: a watcher's badge and tick stay secondary, not faint", () => {
	// `.option-card.theirs .option-badge` is a descendant rule, which the compound
	// reader can't evaluate. What decides the badge is the ORDER of the rules that
	// set it: at the same weight the later one wins, and the disabled rule would
	// otherwise come after the theirs rule and take the badge faint.
	it('the theirs badge rule comes after every disabled badge rule', () => {
		const theirs = optionCss.indexOf('.option-card.theirs .option-badge');
		expect(theirs).toBeGreaterThan(-1);
		expect(theirs).toBeGreaterThan(optionCss.indexOf('.option-card:disabled .option-badge'));
		expect(theirs).toBeGreaterThan(optionCss.indexOf(".option-card[aria-disabled='true'] .option-badge"));
	});

	it('the theirs tick rule comes after the disabled rules that could grey it', () => {
		const tick = optionCss.indexOf('.option-card.theirs .option-picked');
		expect(tick).toBeGreaterThan(-1);
		expect(tick).toBeGreaterThan(optionCss.indexOf('.option-card:disabled .option-badge'));
	});
});
