// tableTitle.test.ts — the one title a table wears in its title bar and on the
// profile page's row for it. Every state a table can be in has a case below.
//
// Which plan a row names is decided on the server (handler/table_title.go) and
// tested there; this file only turns the fields into words.

import { describe, it, expect } from 'vitest';
import type { PlanType, PrologueRankingStep } from '#lib/api/index.js';
import { PLAN_SHORT } from '#lib/components/plans/shared.js';
import { tableTitle, type TableTitleInput } from './tableTitle';

const base: TableTitleInput = {
	phase: 'main_event',
	current_row: 6,
	plan_type: null,
	prologue_ranking_step: null,
	ending_vote_open: false,
	shake_up_category: null,
};
const title = (over: Partial<TableTitleInput>) => tableTitle({ ...base, ...over });

describe('tableTitle: the owner’s four examples', () => {
	it('Row 6 · Seek Answers', () => {
		expect(title({ plan_type: 'seek_answers' })).toBe('Row 6 · Seek Answers');
	});
	it('Prologue · Round 2', () => {
		expect(title({ phase: 'prologue', current_row: 0, prologue_round: 2 })).toBe('Prologue · Round 2');
	});
	it('Lobby', () => {
		expect(title({ phase: 'lobby', current_row: 0 })).toBe('Lobby');
	});
	it('Game over', () => {
		expect(title({ phase: 'ended', current_row: 13 })).toBe('Game over');
	});
});

describe('tableTitle: the Prologue', () => {
	const steps: [PrologueRankingStep | null, string][] = [
		['declare_power', 'Prologue · Power ranking'],
		['place_set_asides_power', 'Prologue · Power ranking'],
		['declare_knowledge', 'Prologue · Knowledge ranking'],
		['place_set_asides_knowledge', 'Prologue · Knowledge ranking'],
		['declare_esteem', 'Prologue · Esteem ranking'],
		['place_set_asides_esteem', 'Prologue · Esteem ranking'],
		['closing', 'Prologue · Closing'],
	];
	it.each(steps)('step %s reads %s', (step, want) => {
		expect(title({ phase: 'prologue', current_row: 0, prologue_ranking_step: step })).toBe(want);
	});

	// While the choosing is open the title names the round, not the stage.
	it.each([1, 2, 3])('choosing in round %i reads Prologue · Round %i', (round) => {
		expect(title({ phase: 'prologue', current_row: 0, prologue_round: round })).toBe(`Prologue · Round ${round}`);
	});

	// Asset Creation is the fallback for a round that is not known: not sent yet (an older
	// server, a cached page), or 0.
	it.each([undefined, 0])('choosing with the round %s falls back to Asset Creation', (round) => {
		expect(title({ phase: 'prologue', current_row: 0, prologue_round: round })).toBe('Prologue · Asset Creation');
	});

	it('names no round once the ranking has begun, whatever round was last held', () => {
		expect(title({ phase: 'prologue', prologue_round: 3, prologue_ranking_step: 'declare_power' })).toBe(
			'Prologue · Power ranking',
		);
		expect(title({ phase: 'prologue', prologue_round: 3, prologue_ranking_step: 'closing' })).toBe(
			'Prologue · Closing',
		);
	});

	it('ignores a stray row, plan or vote flag: they belong to the Main Event', () => {
		expect(
			title({
				phase: 'prologue',
				current_row: 4,
				plan_type: 'make_war',
				ending_vote_open: true,
				prologue_round: 1,
			}),
		).toBe('Prologue · Round 1');
	});

	it('ignores a round outside the Prologue', () => {
		expect(title({ phase: 'main_event', prologue_round: 2 })).toBe('Row 6');
	});
});

describe('tableTitle: the Main Event', () => {
	it('names every plan type the way the rest of the app does', () => {
		for (const [type, name] of Object.entries(PLAN_SHORT)) {
			expect(title({ plan_type: type as PlanType })).toBe(`Row 6 · ${name}`);
		}
	});

	it('is just the row when the row has no plan and no scene', () => {
		expect(title({ plan_type: null })).toBe('Row 6');
		expect(title({ current_row: 13, plan_type: null })).toBe('Row 13');
	});

	it('names the vote over the plan: the flag is set only once the row’s business is done', () => {
		expect(title({ current_row: 7, ending_vote_open: true })).toBe('Row 7 · Ending vote');
		expect(title({ current_row: 7, plan_type: 'seek_answers', ending_vote_open: true })).toBe('Row 7 · Ending vote');
	});

	it('says Scene when the server flags the row as in a scene', () => {
		expect(title({ plan_type: null, title_scene: true })).toBe('Row 6 · Scene');
	});

	it('says Scene over the row’s plan: a plan’s follow-scene is a scene (the server never flags one while a plan resolves)', () => {
		expect(title({ plan_type: 'seek_answers', title_scene: true })).toBe('Row 6 · Scene');
	});

	it('names the plan again once the scene is over (the absent flag reads as false)', () => {
		expect(title({ plan_type: 'seek_answers', title_scene: false })).toBe('Row 6 · Seek Answers');
		expect(title({ plan_type: 'seek_answers' })).toBe('Row 6 · Seek Answers');
	});

	it('names the vote over the scene: the vote is only reached once the scene is done', () => {
		expect(title({ current_row: 7, title_scene: true, ending_vote_open: true })).toBe('Row 7 · Ending vote');
	});

	it('does not let a plan carry over into a Main Event row 0', () => {
		expect(title({ current_row: 0, plan_type: 'seek_answers' })).toBe('Main Event');
	});

	it('falls back to the raw type for a plan type this client does not know', () => {
		expect(title({ plan_type: 'a_new_plan' as PlanType })).toBe('Row 6 · a_new_plan');
	});
});

describe('tableTitle: the Shake-Up and the end', () => {
	it('names the category being shaken up', () => {
		expect(title({ phase: 'shake_up', shake_up_category: 'esteem' })).toBe('Shake-Up · Esteem');
		expect(title({ phase: 'shake_up', shake_up_category: 'knowledge' })).toBe('Shake-Up · Knowledge');
		expect(title({ phase: 'shake_up', shake_up_category: 'power' })).toBe('Shake-Up · Power');
	});

	it('is just the Shake-Up before its first category is set', () => {
		expect(title({ phase: 'shake_up', shake_up_category: null })).toBe('Shake-Up');
	});

	it('does not carry a Main Event plan or vote into the Shake-Up or the end', () => {
		expect(title({ phase: 'shake_up', plan_type: 'seek_answers', ending_vote_open: true })).toBe('Shake-Up');
		expect(title({ phase: 'ended', plan_type: 'seek_answers' })).toBe('Game over');
	});
});

describe('tableTitle: states nobody enters today', () => {
	it('reads the name of a retired phase plainly', () => {
		expect(title({ phase: 'tone_setting' as never })).toBe('Tone setting');
	});

	it('says a phase it has not heard of plainly', () => {
		expect(title({ phase: 'epilogue' as never })).toBe('Epilogue');
	});
});
