import { describe, expect, it } from 'vitest';
import type { PrologueSheetType } from '#lib/api/index.js';
import frames from './takeFrames.json';
import { takeQuestionPhrase, takeQuestionTile } from './takeQuestion';

// takeFrames.json has every tile of the three sheets and the phrase the question uses for it.
// game/prologue_take_frames_test.go checks that it lists exactly the sheets' tiles, so a renamed
// or added tile fails there; this checks the function against every phrase.
const rows = frames as { sheet: PrologueSheetType; name: string; phrase: string }[];

describe('takeQuestionPhrase', () => {
	it('pins all 36 tiles', () => expect(rows).toHaveLength(36));
	for (const { sheet, name, phrase } of rows) {
		it(`${sheet}: ${name}`, () => expect(takeQuestionPhrase(sheet, name)).toBe(phrase));
	}
});

describe('takeQuestionTile', () => {
	it('keeps the frame word out of the tile part', () => {
		expect(takeQuestionTile('titles', 'The Monarch')).toEqual({ frame: 'being', tile: 'the Monarch' });
		expect(takeQuestionTile('hailing_from', 'By the Seaside')).toEqual({
			frame: 'growing up',
			tile: 'by the Seaside',
		});
		expect(takeQuestionTile('hailing_from', 'A Place Far Away')).toEqual({
			frame: 'growing up',
			tile: 'in a Place Far Away',
		});
		expect(takeQuestionTile('laws_rumors', 'Useless Law')).toEqual({ frame: '', tile: 'the Useless Law' });
	});
});
