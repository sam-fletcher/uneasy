// tableTitle.test.ts — the one title a table wears in its title bar and on the
// profile page's row for it. Every state a table can be in has a case below.
//
// Which step a row is on, and which plan, is decided on the server
// (handler/table_title.go) and tested there; this file only turns the fields into
// words.

import { describe, it, expect } from 'vitest';
import type { GamePhase, PlanType, PrologueRankingStep, RankingCategory, TitleStep } from '#lib/api/index.js';
import { PLAN_SHORT } from '#lib/components/plans/shared.js';
import { tableTitle, type TableTitleInput } from './tableTitle';

const base: TableTitleInput = {
	phase: 'main_event',
	current_row: 6,
	plan_type: null,
	prologue_ranking_step: null,
	shake_up_category: null,
};
const title = (over: Partial<TableTitleInput>) => tableTitle({ ...base, ...over });

describe('tableTitle: the owner’s four examples', () => {
	it('Row 6 · Seek Answers', () => {
		expect(title({ title_step: 'plan', plan_type: 'seek_answers' })).toBe('Row 6 · Seek Answers');
	});
	it('Prologue · Round 2', () => {
		expect(title({ phase: 'prologue', current_row: 0, prologue_round: 2 })).toBe('Prologue · Round 2');
	});
	it('Lobby', () => {
		expect(title({ phase: 'lobby', current_row: 0 })).toBe('Lobby');
	});
	it('Game Over', () => {
		expect(title({ phase: 'ended', current_row: 13 })).toBe('Game Over');
	});
});

describe('tableTitle: the Prologue', () => {
	const steps: [PrologueRankingStep | null, string][] = [['closing', 'Prologue · Closing']];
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

	it('names no round once the choosing is over, whatever round was last held', () => {
		expect(title({ phase: 'prologue', prologue_round: 3, prologue_ranking_step: 'closing' })).toBe(
			'Prologue · Closing',
		);
	});

	it('ignores a stray row, step or plan: they belong to the Main Event', () => {
		expect(
			title({
				phase: 'prologue',
				current_row: 4,
				title_step: 'plan',
				plan_type: 'make_war',
				prologue_round: 1,
			}),
		).toBe('Prologue · Round 1');
	});

	it('ignores a round outside the Prologue', () => {
		expect(title({ phase: 'main_event', title_step: 'scene', prologue_round: 2 })).toBe('Row 6 · Scene');
	});
});

describe('tableTitle: the Main Event', () => {
	// The owner's table (2026-12-25).
	const steps: [TitleStep, string][] = [
		['war', 'Row 6 · Ongoing War'],
		['arrival', 'Row 6 · Late Arrival'],
		['scene', 'Row 6 · Scene'],
		['prepare', 'Row 6 · Prepare'],
		['main_character', 'Row 6 · Main Character'],
		['ending_vote', 'Row 6 · Ending Vote'],
		['row_over', 'Row 6'],
	];
	it.each(steps)('step %s reads %s', (step, want) => {
		expect(title({ title_step: step })).toBe(want);
		// A plan left over in the fields is not named outside a plan's step.
		expect(title({ title_step: step, plan_type: 'seek_answers', outer_plan_type: 'host_festivity' })).toBe(want);
	});

	it('names every plan type the way the rest of the app does', () => {
		for (const [type, name] of Object.entries(PLAN_SHORT)) {
			expect(title({ title_step: 'plan', plan_type: type as PlanType })).toBe(`Row 6 · ${name}`);
		}
	});

	it('names a duel inside a festivity, the outer plan first, by the pair’s short names', () => {
		expect(title({ title_step: 'plan', plan_type: 'propose_duel', outer_plan_type: 'host_festivity' })).toBe(
			'Row 6 · Festivity · Duel',
		);
	});

	it('keeps the two plans’ own names when each is alone', () => {
		expect(title({ title_step: 'plan', plan_type: 'host_festivity' })).toBe('Row 6 · Host Festivity');
		expect(title({ title_step: 'plan', plan_type: 'propose_duel', outer_plan_type: null })).toBe(
			'Row 6 · Propose Duel',
		);
	});

	// An older server, or a list cached by an older build.
	it('is just the row when the server has not said which step', () => {
		expect(title({ plan_type: 'seek_answers' })).toBe('Row 6');
		expect(title({ title_step: '', plan_type: 'seek_answers' })).toBe('Row 6');
		expect(title({ title_step: 'plan', plan_type: null })).toBe('Row 6');
		expect(title({ title_step: 'a_new_step' as TitleStep })).toBe('Row 6');
	});

	it('does not let a step carry over into a Main Event row 0', () => {
		expect(title({ current_row: 0, title_step: 'plan', plan_type: 'seek_answers' })).toBe('Main Event');
	});

	it('falls back to the raw type for a plan type this client does not know', () => {
		expect(title({ title_step: 'plan', plan_type: 'a_new_plan' as PlanType })).toBe('Row 6 · a_new_plan');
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

	it('does not carry a Main Event step or plan into the Shake-Up or the end', () => {
		expect(title({ phase: 'shake_up', title_step: 'plan', plan_type: 'seek_answers' })).toBe('Shake-Up');
		expect(title({ phase: 'ended', title_step: 'ending_vote' })).toBe('Game Over');
	});
});

describe('tableTitle: every word of a title takes a capital (owner, 2026-12-25)', () => {
	// Records over the types, so a new phase, step, category or ranking step fails
	// the type check until it is listed here. PLAN_SHORT is one already, over the plans.
	const phases: Record<GamePhase, true> = {
		lobby: true,
		prologue: true,
		main_event: true,
		shake_up: true,
		ended: true,
	};
	const steps: Record<TitleStep, true> = {
		plan: true,
		war: true,
		arrival: true,
		scene: true,
		prepare: true,
		main_character: true,
		ending_vote: true,
		row_over: true,
	};
	const categories: Record<RankingCategory, true> = { power: true, knowledge: true, esteem: true };
	const rankingSteps: Record<PrologueRankingStep, true> = { closing: true };
	const keys = <K extends string>(of: Record<K, unknown>) => Object.keys(of) as K[];

	it('over every phase, step, plan and category', () => {
		const plans = keys(PLAN_SHORT);
		const titles = keys(phases).flatMap((phase) => [
			// Names this client has no words for, which it spells from the server's own.
			title({ phase: 'a_new_phase' as GamePhase }),
			title({ phase, prologue_ranking_step: 'a_new_step' as PrologueRankingStep }),
			title({ phase }),
			title({ phase, current_row: 0 }),
			title({ phase, prologue_round: 2 }),
			...keys(rankingSteps).map((step) => title({ phase, prologue_ranking_step: step })),
			...keys(categories).map((category) => title({ phase, shake_up_category: category })),
			...keys(steps).map((step) => title({ phase, title_step: step })),
			...plans.flatMap((plan) =>
				[null, ...plans].map((outer) => title({ phase, title_step: 'plan', plan_type: plan, outer_plan_type: outer })),
			),
		]);

		expect([...new Set(titles.filter((t) => /(^|\s)\p{Ll}/u.test(t)))]).toEqual([]);
	});
});

describe('tableTitle: states nobody enters today', () => {
	it('reads the name of a retired phase plainly', () => {
		expect(title({ phase: 'tone_setting' as never })).toBe('Tone Setting');
	});

	it('says a phase it has not heard of plainly', () => {
		expect(title({ phase: 'epilogue' as never })).toBe('Epilogue');
	});
});
