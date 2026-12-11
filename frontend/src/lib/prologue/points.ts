// points.ts — what the client keeps of the Prologue's points: what each slot of a tile scores for the
// viewer in the open round (the "+N" on a tile), what a category's own asset adds to its header, the
// peers still sealed this round, and the helpers the board draws with (its ties, the dummy ranks).
//
// The totals are not here. The server alone computes every player's points on every track and the order
// they rank in, and sends them (standing.ts): the client draws what it is sent. A house rule (RULINGS,
// "Points replace the ANY bidding"; DECISIONS, "Points replace ANY: the screens").
//
// Every number comes from pointsValues.ts, the client's copy of game/prologue_points_values.json, so
// this file restates none. Mirrored in Go over the same cases: a case changed in
// game/testdata/prologue_slot_points_cases.json (which names its value by path in the values file)
// changes both suites.

import type { PlayerCardRow, PrologueTrack } from '#lib/api/index.js';
import { trackCode, trackLabel, type SheetTrackProfile, type SlotOutcome } from './choosing.js';
import { POINTS_VALUES, type PointsValues } from './pointsValues.js';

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
	/** The number of players at the table: a two-player take in round 3 scores the values file's special value. */
	players: number;
}

/**
 * What one slot scores on its track for the viewer.
 *
 * - a make or a take of a card asset or a peer: its face;
 * - a slot with no asset: the "moved" value when its card moved this round, or the "held" value
 *   when the viewer already holds the card. Where both are true, the viewer holds it, so it is
 *   the held one: a claim on it is a no-op, and the rule names the holding as the reason for the
 *   lower number;
 * - a take in round 3 at two players: the file's special value, whatever the asset.
 *
 * Null for a face the deck does not have: the number is dropped, as `faceOf` drops the card from
 * the standing. This is called while a screen draws, so a throw here would blank the whole view
 * over one card.
 */
export function slotPoints(args: SlotPointsArgs, values: PointsValues = POINTS_VALUES): number | null {
	const { suit, value, outcome, held, viewerID, round, players } = args;
	if (outcome === 'any') {
		// A viewer can hold a card that moved this round only by claiming it this round, and a
		// claimed viewer has no Claim button, so the two conditions never meet in a claim the server
		// will accept. The holding is checked first anyway, so the precedence is fixed, not left to
		// the order of the table.
		const viewerHolds = held != null && viewerID != null && held.player_id === viewerID;
		return values.noAssetSlot[viewerHolds ? 'held' : 'moved'];
	}
	if (outcome === 'take' && round === 3 && players === 2) return values.twoPlayerRound3Take;
	const points: number | undefined = faceOf(suit, value, values);
	return points ?? null;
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
 * The suit of a category's own asset, and so the track its own-asset value goes to: the one track the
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

// ── The board's tracks ───────────────────────────────────────────────────────

/** The three tracks, in the order the board draws them. */
export const POINT_TRACKS: PrologueTrack[] = ['power', 'knowledge', 'esteem'];

/** One player's points on each track, before the display base (they can be negative). */
export type TrackTotals = Record<PrologueTrack, number>;

/** The face value of a card (an asset's, or a peer's for a heart); undefined for a face the deck lacks,
 *  which scores nothing, as on the server (PointsValues.Face). It runs while a screen draws, so one odd
 *  row must not take the screen down. */
function faceOf(suit: string, value: string, values: PointsValues): number | undefined {
	return (suit === 'H' ? values.peerFace : values.cardFace)[value];
}

// ── The board's numbers ──────────────────────────────────────────────────────

/** What the board shows for a track: the points on top of the display base. */
export function boardNumber(points: number): number {
	return POINTS_VALUES.boardBase + points;
}

/** A peer gained in the open round, whose track stays sealed until the round ends. */
export interface SealedPeer {
	player_id: number;
	card_id: number;
	/** What it will score: its face, or the file's special value for a round-3 take at two players. */
	points: number;
	/** The track, known only to its holder (the cards read leaves it out for everyone else). */
	track: PrologueTrack | null;
}

/** Every peer gained in the open round, with what it will score when its round ends. */
export function sealedPeers(
	cards: PlayerCardRow[],
	round: number,
	players: number,
	values: PointsValues = POINTS_VALUES,
): SealedPeer[] {
	if (round < 1 || round > 3) return [];
	return cards
		.filter((c) => c.card_suit === 'H' && c.moved_round === round && faceOf('H', c.card_value, values) !== undefined)
		.map((c) => ({
			player_id: c.player_id,
			card_id: c.id,
			points:
				c.moved_by_take && round === 3 && players === 2
					? values.twoPlayerRound3Take
					: (faceOf('H', c.card_value, values) ?? 0),
			track: c.peer_track ?? null,
		}));
}

/** Players level on a track: neighbours in the ranking with the same points. */
export interface TieGroup {
	track: PrologueTrack;
	players: number[];
	points: number;
}

/** The groups of players level on a track, in track order, each in the order they rank in (the one whose
 *  last claim came first leads). `points` maps a player to their points on that track. */
export function tieGroups(
	ranked: Record<PrologueTrack, number[]>,
	points: (id: number, t: PrologueTrack) => number,
): TieGroup[] {
	const out: TieGroup[] = [];
	for (const track of POINT_TRACKS) {
		let group: number[] = [];
		const flush = () => {
			if (group.length > 1) out.push({ track, players: group, points: points(group[0], track) });
			group = [];
		};
		for (const id of ranked[track]) {
			if (group.length > 0 && points(group[0], track) !== points(id, track)) flush();
			group.push(id);
		}
		flush();
	}
	return out;
}

// ── The rank slots ───────────────────────────────────────────────────────────

/** The rank slots (1–5) the dummy tokens hold at a table of n real players: none at five, rank 3 at
 *  four, ranks 1 and 5 at three, ranks 1, 3 and 5 at two. Mirrors game.DummyRanks. */
export function dummyRanksForCount(n: number): number[] {
	switch (n) {
		case 4:
			return [3];
		case 3:
			return [1, 5];
		case 2:
			return [1, 3, 5];
		default:
			return [];
	}
}

/** The rank slots real players occupy, best first: 1–5 less the dummies'. For n players it has length n. */
export function openRanksForCount(n: number): number[] {
	const dummies = dummyRanksForCount(n);
	return [1, 2, 3, 4, 5].filter((r) => !dummies.includes(r));
}
