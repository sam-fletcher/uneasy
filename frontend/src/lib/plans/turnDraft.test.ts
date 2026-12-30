import { describe, it, expect } from 'vitest';
import type { Plan, RecordRow, SceneEntry } from '#lib/api/index.js';
import { EventTypes } from '#lib/sync/ws.js';
import { handleWSMessage, type WSContext } from '../../routes/table/[id]/ws-handlers';
import { draftToDraw, fileDraft, sceneTurnKey } from './turnDraft';

const ALICE = 1;
const BOB = 2;

const at = (row: number, focus: number) => ({ current_row: row, focus_player_id: focus });
/** The record, with the scene lines of the turns played so far, by id. */
const record = (...ids: number[]): RecordRow[] => [
	{ row_number: 3, entries: ids.map((id) => ({ id }) as SceneEntry), plans: [] },
];
const alices = { player_id: ALICE };

describe('a draft is drawn only on the turn it was made on (lib/plans/turnDraft)', () => {
	const held = fileDraft(alices, record(10));

	it('stays while a fresh read of the table says the same turn', () => {
		expect(draftToDraw(held, at(3, ALICE), record(10))).toBe(alices);
	});

	it('goes when the focus passes', () => {
		expect(draftToDraw(held, at(3, BOB), record(10))).toBeNull();
	});

	// The turns between end their scenes, so there are newer lines, whether or not the row moved.
	it('does not come back on the same player’s later turn', () => {
		expect(draftToDraw(held, at(3, ALICE), record(10, 11, 12))).toBeNull();
	});

	// The Main Event's start sends no row.advanced: the row is 0 here until the page's load lands, and
	// a draft can beat it. Through the page's own handler, which is what files a draft.
	it('stays when the row reaches the page after the draft does', () => {
		const ctx = { game: at(0, ALICE), recordRows: record(), sceneSetupDraft: null } as unknown as WSContext;
		handleWSMessage(ctx, { type: EventTypes.SceneSetupDraft, payload: alices });
		expect(draftToDraw(ctx.sceneSetupDraft, at(1, ALICE), ctx.recordRows)).toBe(alices);
	});

	it('is its sender’s, so one that arrives before the focus has moved shows once it has', () => {
		const bobs = { player_id: BOB };
		const early = fileDraft(bobs, record(10));
		expect(draftToDraw(early, at(3, ALICE), record(10))).toBeNull();
		expect(draftToDraw(early, at(3, BOB), record(10))).toBe(bobs);
	});
});

// The browser cases (draft_reconnect.spec.ts) pin the player and the row. This pins the turns two plans
// on one row make, which would take four plans to reach in a game of three.
describe('the scene form’s turn (lib/plans/turnDraft)', () => {
	const plan = (row_number: number, status: Plan['status']) => ({ row_number, status }) as Plan;

	it('is new for each follow scene a player sets on one row', () => {
		const first = [plan(3, 'resolved'), plan(3, 'pending'), plan(3, 'pending')];
		const later = [plan(3, 'resolved'), plan(3, 'resolved'), plan(3, 'resolved')];
		expect(sceneTurnKey(at(3, ALICE), later)).not.toBe(sceneTurnKey(at(3, ALICE), first));
	});

	it('is not changed by plans that have not resolved on its row', () => {
		const others = [plan(3, 'pending'), plan(3, 'cancelled'), plan(2, 'resolved'), plan(5, 'pending')];
		expect(sceneTurnKey(at(3, ALICE), others)).toBe(sceneTurnKey(at(3, ALICE), []));
	});

	// No `row.advanced` announces row 1, so the page holds 0 until the Main Event's opening load lands.
	it('is the same at row 0 as at row 1', () => {
		expect(sceneTurnKey(at(0, ALICE), [])).toBe(sceneTurnKey(at(1, ALICE), []));
	});
});
