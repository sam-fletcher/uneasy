import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { declarations, styleOf } from '../shared/cssTestKit';

// The chip's name and its waiting clock sit 4px apart (--space-1), as the shape sits from
// the name (owner's "Tighter names" ruling, 2026-12-11). CornerMark is absolutely placed,
// so the gap can't reach it. Pinned on the stylesheet: this file has no DOM to measure.
const SOURCE = readFileSync(join(__dirname, 'PlayerRow.svelte'), 'utf8');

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
