// points.ts — what each slot of a Prologue tile scores for the viewer in the open round, and
// what a category's own asset adds to its header. A house rule (RULINGS, "Points replace the ANY
// bidding"; DECISIONS, "Points replace ANY: the screens").
//
// Pure. The opened tile's detail rows and the category headers draw from it. Mirrored in Go over
// the same cases (game/testdata/prologue_slot_points_cases.json), so the client and the server
// cannot drift: a case changed there changes both suites.

import type { PlayerCardRow } from '#lib/api/index.js';
import { trackCode, trackLabel, type SheetTrackProfile, type SlotOutcome } from './choosing.js';

/** A card asset scores by its face on its suit's track. */
const CARD_POINTS: Record<string, number> = { A: 99, K: 98, Q: 97, J: 96 };

/** A peer (a heart) scores by its face on the track its holder picks when gaining it. */
const PEER_POINTS: Record<string, number> = { A: 95, K: 94, Q: 93, J: 92 };

/** A slot that brings no asset scores this on every track when its card moved this round... */
export const NO_ASSET_MOVED_POINTS = 11;
/** ...and this when the viewer already holds the card. */
export const NO_ASSET_HELD_POINTS = 3;

/** A category's own asset (the tile's own 7) scores this on its type's track. Shown once in the
 *  category header, never on a slot: a slot's number is what the slot alone scores. */
export const OWN_ASSET_POINTS = 7;

export interface SlotPointsArgs {
	/** The card's suit and face, e.g. 'C' and 'K'. */
	suit: string;
	value: string;
	/** What the slot does for the viewer (choosing.ts, slotOutcome). */
	outcome: SlotOutcome;
	/** The card's row now, or undefined when nobody holds it. */
	held: PlayerCardRow | undefined;
	viewerID: number | null;
	/** The open round. */
	round: number;
	/** The number of players at the table: a two-player take in round 3 scores nothing. */
	players: number;
}

/**
 * What one slot scores on its track for the viewer.
 *
 * - a make or a take of a card asset: its face, 99 to 96;
 * - a make or a take of a peer: its face, 95 to 92;
 * - a slot with no asset: 11 when its card moved this round, or 3 when the viewer already holds
 *   the card. Where both are true, the viewer holds it, so it is 3: a claim on it is a no-op, and
 *   the rule names the holding as the reason for the lower number;
 * - a take in round 3 at two players: 0, whatever the asset.
 *
 * Throws on a face the deck does not have, so a bad card fails loudly rather than scoring 0.
 */
export function slotPoints(args: SlotPointsArgs): number {
	const { suit, value, outcome, held, viewerID, round, players } = args;
	if (outcome === 'any') {
		// A viewer can hold a card that moved this round only by claiming it this round, and a
		// claimed viewer has no Claim button, so the two conditions never meet in a claim the server
		// will accept. The holding is checked first anyway, so the precedence is fixed, not left to
		// the order of the table.
		const viewerHolds = held != null && viewerID != null && held.player_id === viewerID;
		return viewerHolds ? NO_ASSET_HELD_POINTS : NO_ASSET_MOVED_POINTS;
	}
	if (outcome === 'take' && round === 3 && players === 2) return 0;
	const table = suit === 'H' ? PEER_POINTS : CARD_POINTS;
	const points: number | undefined = table[value];
	if (points === undefined) throw new Error(`no slot points for the card ${suit}${value}`);
	return points;
}

/**
 * The word a slot's number stands beside, in capitals: POWER, KNOWLEDGE or ESTEEM for a card
 * asset, ANY TRACK for a peer (the track its holder will pick), and ALL TRACKS for a slot that
 * brings no asset, because it scores on every track.
 */
export function slotTrackWord(suit: string, outcome: SlotOutcome): string {
	if (outcome === 'any') return 'ALL TRACKS';
	if (suit === 'H') return 'ANY TRACK';
	return trackLabel(suit).toUpperCase();
}

/**
 * The suit of a category's own asset, and so the track its +7 goes to: the one track the
 * category's codes leave out. Every sheet supplies exactly two of the three tracks, so this is the
 * one missing one. Null if the profile doesn't have exactly one missing track, which the sheets
 * never produce.
 */
export function sheetOwnSuit(profile: SheetTrackProfile): string | null {
	return profile.missing.length === 1 ? profile.missing[0] : null;
}

/** The code a category's own asset carries in its header, e.g. 'EST' for Titles. */
export function sheetOwnCode(profile: SheetTrackProfile): string {
	const suit = sheetOwnSuit(profile);
	return suit == null ? '' : trackCode(suit);
}
