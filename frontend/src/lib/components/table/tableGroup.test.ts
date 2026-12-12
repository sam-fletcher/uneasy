import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { declarations, styleOf } from '../shared/cssTestKit';

// The column group's width is one value, --table-group, which the table page sets
// per layout. The title bar, the player row and the panes all read it, so the
// header lines up with the columns (owner, 2026-12-11). Pinned on the stylesheets:
// this suite has no DOM. The e2e spec table_group.spec.ts measures the boxes.

const dir = join(__dirname, '..', '..', '..', '..');
const PAGE = readFileSync(join(dir, 'src/routes/table/[id]/+page.svelte'), 'utf8');
const TITLE = readFileSync(join(__dirname, 'TableTitleBar.svelte'), 'utf8');
const ROW = readFileSync(join(__dirname, 'PlayerRow.svelte'), 'utf8');

describe('the table group width', () => {
	const page = declarations(styleOf(PAGE));

	it('the table page sets --table-group for each layout, from the group tokens', () => {
		expect(page).toContainEqual({ selector: '.table-page', prop: '--table-group', value: 'var(--layout-column-max)' });
		expect(page).toContainEqual({
			selector: ".table-page[data-layout='two']",
			prop: '--table-group',
			value: 'var(--layout-group-two)',
		});
		expect(page).toContainEqual({
			selector: ".table-page[data-layout='three']",
			prop: '--table-group',
			value: 'var(--layout-group-three)',
		});
	});

	it('the panes are that wide, and the outer two columns have no padding outside them', () => {
		expect(page).toContainEqual({ selector: '.panes', prop: 'width', value: 'min(100%, var(--table-group))' });
		expect(page.filter((d) => d.prop === 'padding-inline' && d.selector.startsWith('.panes'))).toEqual([]);
	});

	it('the title bar is that wide, centred', () => {
		const decls = declarations(styleOf(TITLE));
		expect(decls).toContainEqual({ selector: '.title-bar', prop: 'width', value: 'min(100%, var(--table-group))' });
		expect(decls).toContainEqual({ selector: '.title-bar', prop: 'margin-inline', value: 'auto' });
	});

	it('the player row contents are that wide, centred, and its fades sit at the group edges', () => {
		const decls = declarations(styleOf(ROW));
		expect(decls).toContainEqual({ selector: '.players', prop: 'width', value: 'min(100%, var(--table-group))' });
		expect(decls).toContainEqual({ selector: '.players', prop: 'margin-inline', value: 'auto' });
		expect(decls).toContainEqual({
			selector: '.player-row::before',
			prop: 'left',
			value: 'max(0px, calc(50% - var(--table-group) / 2))',
		});
		expect(decls).toContainEqual({
			selector: '.player-row::after',
			prop: 'right',
			value: 'max(0px, calc(50% - var(--table-group) / 2))',
		});
	});
});
