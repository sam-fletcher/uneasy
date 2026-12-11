// points.ts — the Prologue's points: what each slot of a tile scores for the viewer in the open
// round, what a category's own asset adds to its header, and every player's number on every track
// (the live board) with the order they rank in. A house rule (RULINGS, "Points replace the ANY
// bidding"; DECISIONS, "Points replace ANY: the screens").
//
// Pure. The opened tile's rows, the category headers and the board draw from it. Mirrored in Go
// (game/prologue_points.go) over the same cases, so the client and the server cannot drift: a case
// changed in game/testdata/prologue_slot_points_cases.json (one slot) or prologue_points_cases.json
// (the totals and the order) changes both suites. The server ranks with the Go one; the board shows
// the live standing with this one.

import type {
	Asset,
	Player,
	PlayerCardRow,
	PrologueClaim,
	PrologueSlotAnyRow,
	PrologueTakeRow,
	PrologueTrack,
} from '#lib/api/index.js';
import { trackCode, trackLabel, type SheetTrackProfile, type SlotOutcome } from './choosing.js';

/** A card asset scores by its face on its suit's track. */
const CARD_POINTS: Record<string, number> = { A: 99, K: 98, Q: 97, J: 96 };

/** A peer (a heart) scores by its face on the track its holder picks when gaining it. */
const PEER_POINTS: Record<string, number> = { A: 95, K: 94, Q: 93, J: 92 };

/** A slot that brings no asset scores this on every track when its card moved this round... (11 until
 *  the cost per asset went, RULINGS 2026-12-11) */
export const NO_ASSET_MOVED_POINTS = 16;
/** ...and this when the viewer already holds the card (3 until then). */
export const NO_ASSET_HELD_POINTS = 8;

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
 * - a slot with no asset: 16 when its card moved this round, or 8 when the viewer already holds
 *   the card. Where both are true, the viewer holds it, so it is 8: a claim on it is a no-op, and
 *   the rule names the holding as the reason for the lower number;
 * - a take in round 3 at two players: 0, whatever the asset.
 *
 * Null for a face the deck does not have: the number is dropped, as `faceOf` drops the card from
 * the standing. This is called while a screen draws, so a throw here would blank the whole view
 * over one card.
 */
export function slotPoints(args: SlotPointsArgs): number | null {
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

// ── Totals and the order ─────────────────────────────────────────────────────

/** The three tracks, in the order the board draws them. */
export const POINT_TRACKS: PrologueTrack[] = ['power', 'knowledge', 'esteem'];

/** A player scores this on every track each time an asset is taken from them. */
export const TAKEN_FROM_POINTS = 5;
/** What the last claim of round 3 pays, spread over the claims before it. */
export const LATENESS_TOTAL = 10;
/** Every track starts here on screen, for display only, so nobody reads a minus sign. */
export const BOARD_BASE = 100;
/** The OpenRound of a game whose three rounds are over: every peer counts. */
export const CLOSED_ROUND = 4;

export interface PointsCard {
	player_id: number;
	suit: string;
	value: string;
	/** The track a heart serves on; '' for a heart with none (it scores nothing) and for any other card. */
	peer_track: string;
	/** The round the card was last made or taken in; 0 when none was recorded (an earlier round). */
	moved_round: number;
	moved_by_take: boolean;
}

export interface PointsFacts {
	players: number[];
	cards: PointsCard[];
	/** Slots that brought no asset, each with what it was recorded as scoring (16 or 8). */
	no_asset_slots: { player_id: number; points: number }[];
	/** Every asset taken during the rounds, one per take, so a chain counts each link: the player it was
	 *  taken from scores TAKEN_FROM_POINTS for each. */
	takes: { from_player_id: number }[];
	/** Every asset held but the main character. A card asset scores through its card; any other is a tile's own. */
	assets: { owner_id: number; type: string; card_asset: boolean }[];
	/** Every claim, in the order they were made. */
	claims: { player_id: number; round: number }[];
	/** The round now being claimed, or CLOSED_ROUND. A peer gained in it or later is sealed, so it does not count yet. */
	open_round: number;
}

export type TrackTotals = Record<PrologueTrack, number>;

const SUIT_TRACK: Record<string, PrologueTrack> = { C: 'power', D: 'knowledge', S: 'esteem' };
// A tile's own asset feeds the track of its type: holdings Power, artifacts Esteem, resources Knowledge.
const TYPE_TRACK: Record<string, PrologueTrack> = { holding: 'power', artifact: 'esteem', resource: 'knowledge' };

/** What a claim made after `before` others in round 3 pays on every track: 10 × before ÷ (players − 1),
 *  rounded down. 0 and 10 at two players, 0/5/10 at three, 0/3/6/10 at four, 0/2/5/7/10 at five. */
export function lateness(before: number, players: number): number {
	if (players < 2) return 0;
	return Math.floor((LATENESS_TOTAL * before) / (players - 1));
}

/** Every player's points on every track, before the display base (they can be negative). */
export function trackPoints(f: PointsFacts): Map<number, TrackTotals> {
	const out = new Map<number, TrackTotals>();
	for (const id of f.players) out.set(id, { power: 0, knowledge: 0, esteem: 0 });
	const n = f.players.length;
	for (const c of f.cards) {
		const pts = out.get(c.player_id);
		if (!pts) continue;
		// A take in round 3 at two players scores nothing for its taker. The player it was taken from still
		// scores their 5, below (takes).
		if (c.moved_by_take && c.moved_round === 3 && n === 2) continue;
		if (c.suit === 'H') {
			if (c.peer_track === '' || c.moved_round >= f.open_round) continue;
			const track = POINT_TRACKS.find((t) => t === c.peer_track);
			if (track) pts[track] += faceOf(c.suit, c.value) ?? 0;
			continue;
		}
		const track = SUIT_TRACK[c.suit];
		if (track) pts[track] += faceOf(c.suit, c.value) ?? 0;
	}
	for (const s of f.no_asset_slots) {
		const pts = out.get(s.player_id);
		if (pts) for (const t of POINT_TRACKS) pts[t] += s.points;
	}
	for (const a of f.assets) {
		const pts = out.get(a.owner_id);
		if (!pts) continue;
		const own = TYPE_TRACK[a.type];
		if (own && !a.card_asset) pts[own] += OWN_ASSET_POINTS;
	}
	for (const t of f.takes) {
		const pts = out.get(t.from_player_id);
		if (pts) for (const track of POINT_TRACKS) pts[track] += TAKEN_FROM_POINTS;
	}
	// The claims made before a player's round-3 claim, counted in the order they were made.
	let before = 0;
	for (const c of f.claims) {
		if (c.round !== 3) continue;
		const pts = out.get(c.player_id);
		if (pts) for (const t of POINT_TRACKS) pts[t] -= lateness(before, n);
		before++;
	}
	return out;
}

/** The face value of a card (an asset's 99 to 96, or a peer's 95 to 92); undefined for a face the deck
 *  lacks, which scores nothing, as on the server (game.FacePoints). It runs inside the live board's
 *  $derived, so one odd row must not take the screen down. */
function faceOf(suit: string, value: string): number | undefined {
	return (suit === 'H' ? PEER_POINTS : CARD_POINTS)[value];
}

/** Every player on each track, highest points first. Level players are parted by whose last claim
 *  came first; a player with no claim sorts last, and two with none by id. */
export function rankTracks(f: PointsFacts): Record<PrologueTrack, number[]> {
	const pts = trackPoints(f);
	const last = new Map<number, number>();
	f.claims.forEach((c, i) => last.set(c.player_id, i));
	const lastClaim = (id: number) => last.get(id) ?? f.claims.length;
	const out = {} as Record<PrologueTrack, number[]>;
	for (const t of POINT_TRACKS) {
		out[t] = [...f.players].sort(
			(a, b) => (pts.get(b)?.[t] ?? 0) - (pts.get(a)?.[t] ?? 0) || lastClaim(a) - lastClaim(b) || a - b,
		);
	}
	return out;
}

/** The facts the points read, from what the table page holds: the players, the cards read, the
 *  assets, the claims and the open round (0 once the choosing is over). */
export function pointsFactsOf(args: {
	players: Pick<Player, 'id'>[];
	cards: PlayerCardRow[];
	slotAnys: PrologueSlotAnyRow[];
	takes: PrologueTakeRow[];
	assets: Pick<Asset, 'owner_id' | 'asset_type' | 'is_main_character' | 'is_destroyed' | 'linked_card_suit'>[];
	claims: PrologueClaim[];
	round: number;
}): PointsFacts {
	return {
		players: args.players.map((p) => p.id),
		cards: args.cards.map((c) => ({
			player_id: c.player_id,
			suit: c.card_suit,
			value: c.card_value,
			peer_track: c.peer_track ?? '',
			moved_round: c.moved_round ?? 0,
			moved_by_take: c.moved_by_take ?? false,
		})),
		// A row with no recorded score is from before it was kept: it scores nothing, as on the server.
		no_asset_slots: args.slotAnys.map((s) => ({ player_id: s.player_id, points: s.points ?? 0 })),
		takes: args.takes.map((t) => ({ from_player_id: t.from_player_id })),
		assets: args.assets
			.filter((a) => !a.is_main_character && !a.is_destroyed)
			.map((a) => ({ owner_id: a.owner_id, type: a.asset_type, card_asset: a.linked_card_suit != null })),
		// The claims' ids grow with time (the server's own order), so sorting by id is the order made.
		claims: [...args.claims].sort((a, b) => a.id - b.id).map((c) => ({ player_id: c.player_id, round: c.turn_number })),
		open_round: args.round === 0 ? CLOSED_ROUND : args.round,
	};
}

// ── The board's numbers ──────────────────────────────────────────────────────

/** What the board shows for a track: the points on top of the display base. */
export function boardNumber(points: number): number {
	return BOARD_BASE + points;
}

/** A peer gained in the open round, whose track stays sealed until the round ends. */
export interface SealedPeer {
	player_id: number;
	card_id: number;
	/** What it will score: its face, or 0 for a round-3 take at two players. */
	points: number;
	/** The track, known only to its holder (the cards read leaves it out for everyone else). */
	track: PrologueTrack | null;
}

/** Every peer gained in the open round, with what it will score when its round ends. */
export function sealedPeers(cards: PlayerCardRow[], round: number, players: number): SealedPeer[] {
	if (round < 1 || round > 3) return [];
	return cards
		.filter((c) => c.card_suit === 'H' && c.moved_round === round && faceOf('H', c.card_value) !== undefined)
		.map((c) => ({
			player_id: c.player_id,
			card_id: c.id,
			points: c.moved_by_take && round === 3 && players === 2 ? 0 : (faceOf('H', c.card_value) ?? 0),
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
