import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import MarginaliaRow from './MarginaliaRow.svelte';

/*
 * The off-turn row wears the note sheet, not the tear (owner ruling,
 * 2026-12-08): it invites the player to fill notes while they wait, where the
 * Closing stage's at-risk row warns of destruction with the tear. The paths
 * are LogMark's own: the marginalia sheet's outline and the tear's left half
 * (LogMark.test.ts pins the same data). Rendered through svelte/server, like
 * the other component tests.
 */

const NOTE_SHEET = 'd="M5 3h10l4 4v14H5z"';
const TEAR = 'd="M10 2.5H4.5v15H10"';

describe('MarginaliaRow · the off-turn suggestion', () => {
	it('draws the note sheet as its glyph', () => {
		const { body } = render(MarginaliaRow, { props: { count: 2 } });
		expect(body).toContain(NOTE_SHEET);
	});

	it("does not draw the tear, the Closing stage's warning mark", () => {
		const { body } = render(MarginaliaRow, { props: { count: 2 } });
		expect(body).not.toContain(TEAR);
	});

	it('has a title only: the step heading above it says what the row is for', () => {
		const { body } = render(MarginaliaRow, { props: { count: 2 } });
		expect(body).not.toContain('row-subtitle');
		expect(body).not.toContain('while you wait');
	});

	it('keeps its wording for one asset and for several', () => {
		expect(render(MarginaliaRow, { props: { count: 1 } }).body).toContain('1 of your assets needs marginalia');
		expect(render(MarginaliaRow, { props: { count: 3 } }).body).toContain('3 of your assets need marginalia');
	});
});
