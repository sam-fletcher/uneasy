import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { usesClass } from './shared/cssTestKit';

// The projection arrow is gone from the opened tile (DECISIONS, "Points replace ANY: the screens":
// "No ↑ in the opened tile"). That is a rule about what appears, so it is checked in the source,
// where PrologueView is too large to render through svelte/server. The numbers and the own-asset value are
// checked on the live screen in tests/e2e/prologue_points.spec.ts.
const view = readFileSync(join(__dirname, 'phases', 'PrologueView.svelte'), 'utf8');

describe('no projection arrow (PrologueView source)', () => {
	it('draws no ↑ anywhere, and no rise mark', () => {
		expect(view).not.toContain('↑');
		expect(usesClass(view, 'rise')).toBe(false);
		expect(view).not.toMatch(/\.rise\s*\{/);
	});
});
