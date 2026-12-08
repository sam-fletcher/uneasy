import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import LogMark from './LogMark.svelte';

/*
 * The note marks. A marginalia is a folded sheet with two lines written on it;
 * the tear is that sheet torn; `written` keeps the pencil for a player's own
 * words that are not a note (a preparer's quoted line). Rendered through
 * svelte/server, like the other shared-mark tests.
 */

const html = (family: string | null) => render(LogMark as never, { props: { family } } as never).body;

const SHEET = ['M5 3h10l4 4v14H5z', 'M15 3v4h4', 'M8.5 12h7', 'M8.5 16h5'];
const PENCIL = ['M4 20h4l10-10a2.83 2.83 0 0 0-4-4L4 16z', 'M13.5 6.5l4 4'];

describe('LogMark · marginalia', () => {
	it('is a folded sheet with two lines written on it, using the four paths exactly', () => {
		const body = html('marginalia');
		for (const d of SHEET) expect(body).toContain(`d="${d}"`);
		expect(body.match(/<path/g)).toHaveLength(SHEET.length);
	});

	it('is not the pencil any more', () => {
		expect(html('marginalia')).not.toContain(PENCIL[0]);
	});
});

describe('LogMark · written', () => {
	it('keeps the pencil drawing, unchanged', () => {
		const body = html('written');
		for (const d of PENCIL) expect(body).toContain(`d="${d}"`);
		expect(body.match(/<path/g)).toHaveLength(PENCIL.length);
	});

	it('is not the note sheet', () => {
		expect(html('written')).not.toContain(SHEET[0]);
	});
});

describe('LogMark · tear', () => {
	it('is still the torn sheet, the marginalia torn', () => {
		expect(html('tear')).toContain('d="M10 2.5H4.5v15H10"');
		expect(html('tear')).toContain('d="M14 6.5h5.5v15H14"');
	});
});

describe('LogMark · the retired asset crest', () => {
	// An asset line wears its asset's type icon now (AssetTypeIcon), so the set no longer
	// draws the `asset` family. An unknown family draws nothing, so this one is blank too.
	it('draws nothing for the asset family, and not the shield it used to draw', () => {
		expect(html('asset')).not.toContain('<path');
		expect(html('asset')).not.toContain('M12 3l8 3v6.5');
	});
});

describe('LogMark · no family', () => {
	it('draws no mark for a missing family', () => {
		expect(html(null)).not.toContain('<svg');
	});

	it('draws no drawing for a family it does not know', () => {
		expect(html('no-such-family')).not.toContain('<path');
	});
});
