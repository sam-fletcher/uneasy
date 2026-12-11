import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { declarations, styleOf } from '../shared/cssTestKit';

// The chip's name and its waiting clock sit 4px apart (--space-1), as the shape sits from
// the name (owner's "Tighter names" ruling, 2026-12-11). CornerMark is absolutely placed,
// so the gap can't reach it. Pinned on the stylesheet: this file has no DOM to measure.
const SOURCE = readFileSync(join(__dirname, 'PlayerRow.svelte'), 'utf8');

describe('PlayerRow — the chip', () => {
	it('spaces the name and the waiting clock 4px apart', () => {
		const decls = declarations(styleOf(SOURCE));
		expect(decls).toContainEqual({ selector: '.row-chip', prop: 'gap', value: 'var(--space-1)' });
	});
});
