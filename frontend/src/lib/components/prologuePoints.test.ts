import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// The points screens (DECISIONS, "Points replace ANY: the screens"): the opened tile's rows show the
// number, the category header carries its own +7, and no arrow is drawn anywhere. PrologueView is
// too large to render through svelte/server, so these read its source; the e2e specs read the live
// screen.
const view = readFileSync(join(__dirname, 'phases', 'PrologueView.svelte'), 'utf8');

describe('the points screens (PrologueView source)', () => {
	it('draws no projection arrow in an opened tile', () => {
		expect(view).not.toContain('↑');
		expect(view).not.toContain('class="rise"');
		expect(view).not.toMatch(/\.rise\s*\{/);
	});

	it('writes each slot as its number and then its track word', () => {
		expect(view).toContain('{@const points = pointsFor(c.suit, c.value, state)}');
		expect(view).toContain('<span class="detail-points">+{points}</span>');
		expect(view).toContain('{slotTrackWord(c.suit, state)}');
	});

	it('shows the category own +7 beside its name, from the one track its codes leave out', () => {
		expect(view).toContain('{#if sheetOwnCode(profile)}');
		expect(view).toContain('+{OWN_ASSET_POINTS} {sheetOwnCode(profile)}');
	});
});
