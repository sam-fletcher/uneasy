import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import AskQuestion from './AskQuestion.svelte';
import type { PlanContext } from '../types';

// After a veto, the asker's replacement question has one target, the vetoing
// player, and it is pre-selected. The chip row is locked (readOnly) because the
// target cannot change, but it is the ASKER'S OWN pick: it stays bright gold for
// them and is theirs only for everyone else. Locked and theirs are different
// questions: a locked pick is still yours.

const ASKER = 2;
const VETOER = 3;
const PREPARER = 1;

const PLAYERS = [
	{ id: PREPARER, display_name: 'alice' },
	{ id: ASKER, display_name: 'bob' },
	{ id: VETOER, display_name: 'carol' },
];

const plan = { id: 30, plan_type: 'seek_answers', preparer_id: PREPARER, status: 'resolving', row_number: 6 };

function draw(seat: number) {
	const ctx = {
		gameID: 1,
		currentRow: 6,
		endingMode: null,
		plans: [plan] as never,
		assets: [] as never,
		players: PLAYERS as never,
		rankings: [] as never,
		currentPlayerID: seat,
		focusPlayerID: PREPARER,
		isFocusPlayer: seat === PREPARER,
		rollActive: false,
		rollOutcome: null,
		activeRoll: null,
		onRollCreated: () => {},
		onPlansChanged: () => {},
		onPlanPrepared: () => {},
		readOnly: seat !== PREPARER,
		prepDraft: null,
		emitPrepDraft: () => {},
	} as unknown as PlanContext;
	// The scene's veto: the asker must ask the vetoer again, so the only choice is the vetoer.
	const scene = {
		amChoiceActor: seat === ASKER,
		askVetoedTargetID: VETOER,
		pendingQuestion: null,
		questionTargets: [PLAYERS[2]],
	};
	const drafts = { aqPickedID: null, aqQuestion: '' };
	return render(AskQuestion, { props: { ctx, plan, scene, drafts } as never }).body;
}

/** The opening tag of the chip for one player, whole. */
const chipFor = (html: string, name: string) =>
	html
		.match(
			new RegExp(
				`<button\\b[^>]*class="[^"]*\\bchip\\b[^"]*"[^>]*>(?:(?!</button>)[\\s\\S])*?${name}[\\s\\S]*?</button>`,
			),
		)?.[0]
		.match(/^<button[^>]*>/)?.[0] ?? '';

describe("a veto-locked question: the asker's own forced target", () => {
	it('is gold for the asker: selected, not theirs, and still inert', () => {
		const tag = chipFor(draw(ASKER), 'carol');
		expect(tag, 'the vetoer chip').not.toBe('');
		expect(tag).toMatch(/\bselected\b/);
		expect(tag).not.toMatch(/\btheirs\b/);
		expect(tag).toContain('disabled');
	});

	it('is grey for everyone else: theirs, not selected', () => {
		const tag = chipFor(draw(PREPARER), 'carol');
		expect(tag).toMatch(/\btheirs\b/);
		expect(tag).not.toMatch(/\bselected\b/);
	});
});
