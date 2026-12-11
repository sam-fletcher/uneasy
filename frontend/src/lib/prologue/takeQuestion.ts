// The take note's question, "Why does <the tile> let you take <asset> from <holder>?", has to
// read as English for every tile on every sheet. Tile names are written as titles ("In the
// Capital", "The Monarch", "Useless Law"), so the tile cannot be dropped into the sentence as it
// is. One frame per sheet, never one per tile (the owner, 2026-12-10); the pinned phrase for each
// of the 36 tiles is takeFrames.json, which game/prologue_take_frames_test.go checks against the
// sheets themselves, so a renamed tile fails a test instead of the screen.
import type { PrologueSheetType } from '#lib/api/index.js';

export type TakeQuestionTile = {
	/** The frame word(s) before the tile's own part: "being", "growing up", or nothing. */
	frame: string;
	/** The tile's part of the phrase, set in the style the sheet gives a tile's title. */
	tile: string;
};

/** Lowercases the first word of a tile's name only ("In the Capital" -> "in the Capital"). */
function lowerFirstWord(name: string): string {
	return name.replace(/^\p{L}/u, (c) => c.toLowerCase());
}

/**
 * The two parts of the phrase after "Why does": the frame, then the tile's part.
 *  - Titles: "being" + the name with its leading "The" lowercased ("being the Monarch").
 *  - Hailing From: "growing up" + the name with its first word lowercased, and "in " first when
 *    that word was "The" or "A" ("growing up in the Plains", "growing up in a Place Far Away",
 *    "growing up by the Seaside", "growing up underground").
 *  - Laws & Rumors: "the " + the name ("the Useless Law").
 * Keyed on the sheet's type, not on any tile's name.
 */
export function takeQuestionTile(sheetType: PrologueSheetType, name: string): TakeQuestionTile {
	switch (sheetType) {
		case 'titles':
			return { frame: 'being', tile: lowerFirstWord(name) };
		case 'hailing_from': {
			const first = name.split(' ')[0];
			const tile = first === 'The' || first === 'A' ? `in ${lowerFirstWord(name)}` : lowerFirstWord(name);
			return { frame: 'growing up', tile };
		}
		case 'laws_rumors':
			return { frame: '', tile: `the ${name}` };
	}
}

/** The phrase in one piece, as the sentence reads it. */
export function takeQuestionPhrase(sheetType: PrologueSheetType, name: string): string {
	const { frame, tile } = takeQuestionTile(sheetType, name);
	return frame ? `${frame} ${tile}` : tile;
}
