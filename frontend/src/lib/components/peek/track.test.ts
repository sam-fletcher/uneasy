import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import TrackCard from './TrackCard.svelte';
import TrackBoard from '#lib/components/phases/prologue/TrackBoard.svelte';
import { PEEK_LAYER_KEY } from '#lib/peek/assetPeek.svelte.js';
import { text } from '#lib/testing/html.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { declarations, styleOf } from '../shared/cssTestKit';
import type { Player } from '#lib/api/index.js';

/*
 * A track's heading on the Rankings sheet and the card of its plans it opens (owner,
 * 2026-12-14). Rendered through svelte/server (no DOM): opening and closing are PeekLayer's,
 * shared with every peek.
 */

const players = [{ id: 1, display_name: 'alice', seat_order: 1 } as Player];
// A sheet's context: it draws peeks.
const sheet = new Map<symbol, unknown>([[PEEK_LAYER_KEY, Symbol('layer')]]);
const board = (props: Record<string, unknown>, context: Map<symbol, unknown> = sheet) =>
	render(TrackBoard as never, { props: { players, rankings: [], ...props }, context } as never).body;
const presses = (out: string) => out.match(/data-track-peek/g) ?? [];

describe("a track's card", () => {
	it("lists the track's four plans in the plan sheet's order, under the track's name", () => {
		const plans = (track: string) => text(render(TrackCard, { props: { track } as never }).body);
		expect(plans('power')).toBe('Power plans Make Demands Propose Decree Exchange Courtiers Make War');
		expect(plans('knowledge')).toBe(
			'Knowledge plans Make Introductions Seek Answers Chronicle Histories Clandestinely Liaise',
		);
		expect(plans('esteem')).toBe('Esteem plans Spread Propaganda Spread Rumors Propose Duel Host Festivity');
	});
});

describe("the board's headings", () => {
	it("press on the Rankings sheet's board, each naming its track's plans", () => {
		const out = board({ plansPeek: true });
		expect(presses(out)).toHaveLength(3);
		for (const name of ['Power', 'Knowledge', 'Esteem']) {
			expect(out).toContain(`aria-label="${name} plans"`);
		}
		expect(out).toContain('role="button"');
	});

	it('stay plain labels everywhere else: the Prologue screens and the end screen', () => {
		const out = board({});
		expect(presses(out)).toHaveLength(0);
		expect(text(out)).toContain('Power');
	});

	it('stay plain where no card can be drawn', () => {
		const out = board({ plansPeek: true }, new Map());
		expect(presses(out)).toHaveLength(0);
		expect(text(out)).toContain('Knowledge');
	});
});

describe("the heading's tap box", () => {
	it("is the full 44px tall, stacked above the rank-1 row it hangs over, so a tap there is the heading's", () => {
		const css = declarations(styleOf(readFileSync(join(__dirname, 'TrackPeekLink.svelte'), 'utf8')));
		const box = (prop: string) => css.find((d) => d.selector === '.track-link::after' && d.prop === prop)?.value;
		expect(box('height')).toBe('var(--size-tap)');
		expect(box('z-index')).toBe('1');
	});
});

describe("the heading's colour", () => {
	it('is deep gold where it presses, so its dots can be seen; the plain label stays faint', () => {
		const css = (file: string) => declarations(styleOf(readFileSync(join(__dirname, file), 'utf8')));
		const colour = (file: string, selector: string) =>
			css(file).find((d) => d.selector === selector && d.prop === 'color')?.value;
		expect(colour('TrackPeekLink.svelte', '.track-link')).toBe('var(--color-text-gold)');
		expect(colour('../phases/prologue/TrackBoard.svelte', '.col-label')).toBe('var(--color-text-faint)');
	});
});
