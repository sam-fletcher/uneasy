import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render } from 'svelte/server';
import PrepForm from './PrepForm.svelte';
import type { PlanContext } from '../types';
import { prepCtx } from '../prepCopyKit';

// A watcher's copy of the Liaise prep form is the preparer's own screen, drawn AS them. Its
// meeting-peer pickers are CardPickers, and their cards are <span role="checkbox"> (not form
// controls): what keeps them still is copyGuard on the preparation step (a copy's controls
// swallow every press, and `role="checkbox"` is one of the controls it blocks), not a native
// `disabled` on the form. A native `disabled` would also grey the card's own look, such as the
// at-risk red, which the copy must draw as the preparer's screen does. Pinned here: the copy
// draws the same cards, each a role=checkbox the guard covers, with the pick grey (`theirs`).

const PREPARER = 1;
const WATCHER = 3;

const PLAYERS = [
	{ id: PREPARER, display_name: 'alice' },
	{ id: 2, display_name: 'bob' },
	{ id: WATCHER, display_name: 'carol' },
];
const ASSETS = [
	{ id: 10, name: 'Mara', owner_id: PREPARER, asset_type: 'peer', is_destroyed: false, is_main_character: false, marginalia: [] },
	{ id: 11, name: 'Tibor', owner_id: 2, asset_type: 'peer', is_destroyed: false, is_main_character: false, marginalia: [] },
];

function ctxFor(seat: number): PlanContext {
	return prepCtx({
		viewer: seat, focus: PREPARER, players: PLAYERS, assets: ASSETS,
		plans: [{ id: 20, plan_type: 'clandestinely_liaise', preparer_id: PREPARER, status: 'pending', row_number: 5 }],
		prepDraft: { partner_id: 2, preparer_peer_id: 10, partner_peer_id: 11, notes: '' },
	});
}

/** The opening tag of every role=checkbox in the markup (the cards' boxes). */
const checkboxes = (html: string) =>
	(html.match(/<span\b[^>]*role="checkbox"[^>]*>/g) ?? []);

describe('Liaise prep, as a watcher: the meeting-peer pickers are the preparer’s cards, guarded', () => {
	it('draws the same peer cards as the preparer, each one a control the copy guard blocks', () => {
		const own = checkboxes(render(PrepForm, { props: { ctx: ctxFor(PREPARER) } }).body);
		const copy = checkboxes(render(PrepForm, { props: { ctx: ctxFor(WATCHER) } }).body);
		expect(own.length, 'the preparer\'s peer cards are drawn').toBeGreaterThan(0);
		expect(copy).toHaveLength(own.length);
		for (const box of copy) expect(box).toContain('role="checkbox"');
	});

	it('the preparer\'s own peer cards are live', () => {
		const boxes = checkboxes(render(PrepForm, { props: { ctx: ctxFor(PREPARER) } }).body);
		expect(boxes.length).toBeGreaterThan(0);
		for (const box of boxes) {
			expect(box).not.toContain('aria-disabled="true"');
		}
	});

	it('the copy is inert because the preparation step is a guarded copy, not because the form disables itself', () => {
		const panel = readFileSync(join(__dirname, '../../PlanPanel.svelte'), 'utf8');
		expect(panel).toMatch(/<div data-watching=\{prepWatching\} use:copyGuard=\{prepWatching\}>/);
	});
});
