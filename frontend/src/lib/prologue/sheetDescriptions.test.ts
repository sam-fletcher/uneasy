import { describe, expect, it } from 'vitest';
import { SHEET_DESCRIPTIONS } from './sheetDescriptions';

// The category lines under each sheet's name in the picker (the ruling's words, 2026-12-15).
describe('the category lines', () => {
	it('say what a law or rumor sheet is for, in the owner’s words, with the public record in lower case', () => {
		expect(SHEET_DESCRIPTIONS.laws_rumors).toBe(
			'What do people whisper, or decree? Add a law or rumor to the public record, and gain a resource from it.',
		);
	});

	it('promise a holding in your homeland and no description of it, which no step asks for', () => {
		expect(SHEET_DESCRIPTIONS.hailing_from).toBe('Where do you come from? Gain a holding in your homeland.');
		expect(SHEET_DESCRIPTIONS.hailing_from).not.toMatch(/describe/i);
	});

	it('leave the titles line as it was', () => {
		expect(SHEET_DESCRIPTIONS.titles).toBe(
			'Who are you at court? Claim a station and gain an artifact of office. The title goes on your main character.',
		);
	});
});
