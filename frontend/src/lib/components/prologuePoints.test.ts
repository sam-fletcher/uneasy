import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// The projection arrow is gone from the opened tile (DECISIONS, "Points replace ANY: the screens":
// "No ↑ in the opened tile"). That is a rule about what appears, so it is checked in the source,
// where PrologueView is too large to render through svelte/server. The numbers and the own-asset value are
// checked on the live screen in tests/e2e/prologue_points.spec.ts.
const view = readFileSync(join(__dirname, 'phases', 'PrologueView.svelte'), 'utf8');

describe('no projection arrow (PrologueView source)', () => {
	it('draws no ↑ anywhere, and no rise mark', () => {
		expect(view).not.toContain('↑');
		expect(view).not.toContain('class="rise"');
		expect(view).not.toMatch(/\.rise\s*\{/);
	});
});
