import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import PrepForm from './PrepForm.svelte';
import type { PlanContext } from '../types';

// A watcher's copy of the Liaise prep form is the focus player's form, read-only.
// Its meeting-peer pickers are CardPickers, and their cards are <span role="checkbox">
// (not form controls), so a fieldset cannot make them inert: each card must be told
// it is disabled. Pinned here so the mirror cannot go live again.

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
	const isPreparer = seat === PREPARER;
	return {
		gameID: 1, currentRow: 5, endingMode: null,
		plans: [{ id: 20, plan_type: 'clandestinely_liaise', preparer_id: PREPARER, status: 'pending', row_number: 5 }] as never,
		assets: ASSETS as never, players: PLAYERS as never, rankings: [] as never,
		currentPlayerID: seat, focusPlayerID: PREPARER, isFocusPlayer: isPreparer,
		rollActive: false, rollOutcome: null, activeRoll: null,
		onRollCreated: () => {}, onPlansChanged: () => {}, onPlanPrepared: () => {},
		readOnly: !isPreparer,
		prepDraft: isPreparer ? null : { partner_id: 2, preparer_peer_id: 10, partner_peer_id: 11, notes: '' },
		emitPrepDraft: () => {},
	} as unknown as PlanContext;
}

/** The opening tag of every role=checkbox in the markup (the cards' boxes). */
const checkboxes = (html: string) =>
	(html.match(/<span\b[^>]*role="checkbox"[^>]*>/g) ?? []);

describe('Liaise prep, as a watcher: the meeting-peer pickers are inert', () => {
	it('every peer card a watcher sees is disabled, with no tab stop', () => {
		const boxes = checkboxes(render(PrepForm, { props: { ctx: ctxFor(WATCHER) } }).body);
		expect(boxes.length, 'the preparer\'s peer cards are drawn').toBeGreaterThan(0);
		for (const box of boxes) {
			expect(box).toContain('aria-disabled="true"');
			expect(box).toContain('tabindex="-1"');
		}
	});

	it('the preparer\'s own peer cards are live', () => {
		const boxes = checkboxes(render(PrepForm, { props: { ctx: ctxFor(PREPARER) } }).body);
		expect(boxes.length).toBeGreaterThan(0);
		for (const box of boxes) {
			expect(box).not.toContain('aria-disabled="true"');
		}
	});
});
