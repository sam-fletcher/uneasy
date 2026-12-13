import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render } from 'svelte/server';
import { declarations, styleOf } from '../shared/cssTestKit';
import PlayerRow from './PlayerRow.svelte';
import type { Player } from '#lib/api/index.js';

// The chip's name and its waiting clock sit 4px apart (--space-1), as the shape sits from
// the name (owner's "Tighter names" ruling, 2026-12-11). CornerMark is absolutely placed,
// so the gap can't reach it. Pinned on the stylesheet: this file has no DOM to measure.
const SOURCE = readFileSync(join(__dirname, 'PlayerRow.svelte'), 'utf8');
const CLOCK_SOURCE = readFileSync(join(__dirname, 'ChipClock.svelte'), 'utf8');

/** The CSS with every @media block removed (brace-matched), so a test sees only
 *  the rules that apply at every width. declarations() would read a media rule's
 *  body as if it were top level. */
function outsideMedia(css: string): string {
	let out = '';
	let i = 0;
	for (;;) {
		const at = css.indexOf('@media', i);
		if (at < 0) return out + css.slice(i);
		out += css.slice(i, at);
		let depth = 0;
		let j = css.indexOf('{', at);
		for (; j < css.length; j++) {
			if (css[j] === '{') depth++;
			else if (css[j] === '}' && --depth === 0) break;
		}
		i = j + 1;
	}
}

describe('PlayerRow — the chip', () => {
	it('spaces the name and the waiting clock 4px apart', () => {
		const decls = declarations(styleOf(SOURCE));
		expect(decls).toContainEqual({ selector: '.row-chip', prop: 'gap', value: 'var(--space-1)' });
	});
});

describe('PlayerRow — the row', () => {
	it('centres the chips at every width, not only from 744px up', () => {
		// Pinned outside @media: a rule only in the wide query would leave the chips
		// left-aligned on a phone, and this test is the only one that reads that.
		const decls = declarations(outsideMedia(styleOf(SOURCE)));
		expect(decls).toContainEqual({ selector: '.players', prop: 'justify-content', value: 'safe center' });
	});
});

// At five players the chips' side padding drops from 12px to 8px, so more of the row
// fits on a phone (owner, 2026-12-12). ChipClock reads the same --row-chip-pad, so the
// clock's window still ends at the chip's inner edge.
describe('PlayerRow — five players', () => {
	const seated = (n: number) =>
		Array.from({ length: n }, (_, i) => ({
			id: i + 1,
			display_name: `p${i + 1}`,
			seat_order: i + 1,
			token_color: null,
		})) as unknown as Player[];
	const navTag = (n: number) => {
		const body = render(
			PlayerRow as never,
			{
				props: {
					players: seated(n),
					currentPlayerID: 1,
					waitingPlayerIDs: new Set(),
					atRiskByPlayer: new Map(),
					onSelect: () => {},
				},
			} as never,
		).body;
		const m = body.match(/<nav[^>]*>/);
		expect(m).not.toBeNull();
		return m![0];
	};

	it('marks the row crowded at five players and not at four', () => {
		expect(navTag(5)).toMatch(/class="[^"]*\bcrowded\b/);
		expect(navTag(4)).not.toMatch(/\bcrowded\b/);
	});

	it('gives the chips of a crowded row 8px side padding, through the variable the clock reads', () => {
		const decls = declarations(styleOf(SOURCE));
		expect(decls).toContainEqual({
			selector: '.players.crowded .row-chip',
			prop: '--row-chip-pad',
			value: 'var(--space-2)',
		});
		expect(decls).toContainEqual({
			selector: '.players.crowded .row-chip',
			prop: 'padding-inline',
			value: 'var(--row-chip-pad)',
		});
	});

	it("sizes the clock's window from the chip's padding, so it ends at the chip's inner edge", () => {
		// The window takes back the chip's right padding (margin-right) and is that padding
		// wide when closed. A hard-coded 12px here would stick 4px past a crowded chip's edge.
		const decls = declarations(styleOf(CLOCK_SOURCE)).filter((d) => d.selector === '.clock-window');
		expect(decls).toContainEqual({
			selector: '.clock-window',
			prop: '--pad',
			value: 'var(--row-chip-pad, var(--space-3))',
		});
		expect(decls).toContainEqual({ selector: '.clock-window', prop: '--closed', value: 'var(--pad)' });
		expect(decls).toContainEqual({
			selector: '.clock-window',
			prop: 'margin-right',
			value: 'calc(-1 * var(--pad))',
		});
	});
});
