// sheetDescriptions.ts — the line under each category's name in the Prologue's picker, keyed by the
// stable sheet type rather than the presentational display_name. The Laws & Rumors and Hailing From
// lines are the ruling's words (DECISIONS, Screen anatomy, "Laws and rumors explained", 2026-12-15): the
// second used to promise "Describe your homeland", which no step asked for.
import type { PrologueSheetType } from '#lib/api/index.js';

export const SHEET_DESCRIPTIONS: Record<PrologueSheetType, string> = {
	titles:
		'Who are you at court? Claim a station and gain an artifact of office. The title goes on your main character.',
	hailing_from: 'Where do you come from? Gain a holding in your homeland.',
	laws_rumors:
		'What do people whisper, or decree? Add a law or rumor to the public record, and gain a resource from it.',
};
