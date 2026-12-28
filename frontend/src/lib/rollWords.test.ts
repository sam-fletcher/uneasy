import { describe, expect, it } from 'vitest';
import type { DiceRoll, Plan } from '#lib/api/index.js';
import { plainSlots } from '#lib/slotText.js';
import { rollTitle, rollWords, type RollWords } from './rollWords.js';

const players = [
	{ id: 1, display_name: 'alice' },
	{ id: 2, display_name: 'bob' },
];
const assets = [{ id: 5, name: 'Old Marrow' }];

const plan = (plan_type: string, data: Record<string, unknown> = {}, over: Partial<Plan> = {}) =>
	({
		id: 9,
		plan_type,
		preparer_id: 1,
		preparation_notes: 'Who holds the holdfast?',
		resolution_data: JSON.stringify(data),
		...over,
	}) as unknown as Plan;

const plain = (s: string) => plainSlots(s, { players, assets });
const read = (w: RollWords) => ('line' in w ? plain(w.line) : [plain(w.label), w.text]);
const words = (p: Plan, plans: Plan[] = []) => read(rollWords(p, plans));

describe('rollWords', () => {
	it('quotes the preparation under its preparer’s name, and Seek Answers as a question asked', () => {
		expect(words(plan('make_introductions'))).toEqual(['alice', 'Who holds the holdfast?']);
		expect(words(plan('seek_answers'))).toEqual(['alice asks', 'Who holds the holdfast?']);
	});

	it('quotes the message as stated, or as prepared where none was kept', () => {
		expect(words(plan('spread_propaganda', { spread_propaganda: { pre_roll_text: 'Rise.' } }))).toEqual([
			'The message',
			'Rise.',
		]);
		expect(words(plan('spread_propaganda'))).toEqual(['The message, as prepared', 'Who holds the holdfast?']);
	});

	it('keeps the rumor under the label it had before the roll, whatever the roll did', () => {
		const p = plan('spread_rumors', { spread_rumors: { rumor_text: 'bob cheats.', counter_rumor_text: 'No.' } });
		expect(words(p)).toEqual(['The rumor', 'bob cheats.']);
	});

	it('quotes a decree as it was debated, not as its amendments left it', () => {
		const amended = { debate_text: 'No armies.', law_text: 'No armies, ever.', amended_by: [2] };
		expect(words(plan('propose_decree', { propose_decree: amended }))).toEqual(['alice proposes', 'No armies.']);
		// A debate opened before its words were kept: the law's own, until someone amends it.
		expect(words(plan('propose_decree', { propose_decree: { law_text: 'No armies.' } }))).toEqual([
			'alice proposes',
			'No armies.',
		]);
		const lost = { law_text: 'No armies, ever.', amended_by: [2] };
		expect(words(plan('propose_decree', { propose_decree: lost }))).toBe('alice prepared Propose Decree');
	});

	it('with nothing to quote, says what was prepared and against what', () => {
		const target = plan('seek_answers', {}, { id: 4, preparer_id: 2, row_number: 5 });
		const demand = plan('make_demands', {}, { preparation_notes: '  ', targeted_plan_id: 4 });
		expect(words(demand, [demand, target])).toBe("alice prepared Make Demands against bob's Seek Answers (row 5)");
		const trade = plan('exchange_courtiers', {}, { preparation_notes: '', target_player_id: 2, target_asset_id: 5 });
		expect(words(trade)).toBe("alice prepared Exchange Courtiers for bob's Old Marrow");
		expect(words(plan('make_introductions', {}, { preparation_notes: '' }))).toBe('alice prepared Make Introductions');
	});

	it('titles a festivity’s roll by its guest', () => {
		const rolled = { actor_id: 2 } as DiceRoll;
		expect(plain(rollTitle(plan('seek_answers'), rolled))).toBe('The roll · Seek Answers');
		expect(plain(rollTitle(plan('host_festivity'), rolled))).toBe("bob's roll · Host Festivity");
	});
});
