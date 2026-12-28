import { describe, expect, it, vi } from 'vitest';
import { pressSeeTheDice, rollLine } from './rollLine';

const post = (data: Record<string, unknown> = {}, over: { body?: string; plan_id?: number | null } = {}) => ({
	system_code: 'roll.resolved',
	plan_id: 4 as number | null,
	body: '@@1|Ash@@ rolled 4 vs difficulty 4 → Make',
	system_data: { roll_id: 12, effective_difficulty: 4, dice_for: 5, dice_against: 2, ...data },
	...over,
});
const keptBack = (p: ReturnType<typeof post>) => rollLine(p, [])?.keptBack;

describe('rollLine: the words that keep a result back', () => {
	it('says how many dice were thrown for the roll and against what, under the roller’s own name', () => {
		expect(rollLine(post(), [])).toEqual({ rollID: 12, keptBack: '@@1|Ash@@ rolled five dice against difficulty 4.' });
	});

	it('counts in words to ten, one die in the singular', () => {
		expect([0, 1, 7, 13].map((dice_for) => keptBack(post({ dice_for })))).toEqual([
			'@@1|Ash@@ rolled no dice against difficulty 4.',
			'@@1|Ash@@ rolled one die against difficulty 4.',
			'@@1|Ash@@ rolled seven dice against difficulty 4.',
			'@@1|Ash@@ rolled 13 dice against difficulty 4.',
		]);
	});

	it('leaves a roll from before posts counted their dice saying its result, and still a roll’s line', () => {
		expect(rollLine(post({ dice_for: undefined }), [])).toEqual({ rollID: 12, keptBack: null });
	});

	it('leaves a duel’s roll, a roll with no plan and every other post as they were', () => {
		expect(rollLine(post(), [{ id: 4, plan_type: 'propose_duel' }])).toBeNull();
		expect(rollLine(post({}, { plan_id: null }), [])).toBeNull();
		expect(rollLine(post({ roll_id: undefined }), [])).toBeNull();
		expect(rollLine({ ...post(), system_code: 'plan.resolved' }, [])).toBeNull();
	});

	it('takes a roll of another plan’s type, and one whose plan has not loaded, as a line that may be kept back', () => {
		expect(rollLine(post(), [{ id: 4, plan_type: 'seek_answers' }])?.keptBack).toContain('five dice');
		expect(rollLine(post(), [{ id: 9, plan_type: 'propose_duel' }])?.keptBack).toContain('five dice');
	});
});

describe('pressSeeTheDice', () => {
	it('opens that roll’s sheet, and is not a tap on the line', () => {
		const press = { stopPropagation: vi.fn() };
		const openRoll = vi.fn();
		pressSeeTheDice(press, 12, openRoll);
		expect(openRoll).toHaveBeenCalledExactlyOnceWith(12);
		expect(press.stopPropagation).toHaveBeenCalled();
	});
});
