import { apiFetch } from './client';
import type { PrologueClaimOutcome, PrologueRoundState } from '#lib/prologue/claimApply.js';
import type { SlotOutcome } from '#lib/prologue/choosing.js';
import type { PrologueSheet, PrologueClaim, PlayerCardRow, PrologueSheetType, AssetType, Asset } from './types';

export function getPrologueSheets(gameID: string | number): Promise<
	{
		sheets: PrologueSheet[];
		claims: PrologueClaim[];
		/** The first player still to claim in the open round: the one-at-a-time shape, kept for old
		 *  clients. Read `claimant_ids`. */
		current_player_id: number | null;
		turn_number: number;
	} & PrologueRoundState
> {
	return apiFetch(`/tables/${gameID}/prologue/sheets`);
}

export function getPrologueCards(
	gameID: string | number,
): Promise<{ cards: PlayerCardRow[]; standing: PrologueStanding }> {
	return apiFetch(`/tables/${gameID}/prologue/cards`);
}

export interface PrologueCardAssetText {
	suit: string;
	value: string;
	text: string;
}

export function choosePrologue(
	gameID: string | number,
	body: {
		sheet_type: PrologueSheetType;
		/** The tile's fixed id (PrologueChoice.id). */
		tile_id: string;
		asset_text: string;
		asset_marginalia: string[];
		marginalia_text?: string;
		law_or_rumor_text?: string;
		card_assets: PrologueCardAssetText[];
		/** The taker's note on each asset the claim takes, keyed by card like card_assets. Required
		 *  for a take (400 without it), except for an asset already holding four marginalia. */
		take_notes: PrologueCardAssetText[];
		/** What the sheet showed for each of the tile's cards: make, take or ANY. Required: the
		 *  server refuses the claim (409) if one differs from its own answer, and refuses a claim
		 *  that sends none. */
		expected_outcomes: { suit: string; value: string; outcome: SlotOutcome }[];
		/** The track each peer the claim gains serves on: one for every heart slot that makes or
		 *  takes. Sent on every claim, an empty list for a tile with no heart: a body with no such
		 *  field at all is a tab from before tracks, and the server answers it with the reload 409. */
		peer_tracks: { suit: string; value: string; track: PrologueTrack }[];
		/** How a made peer serves on its track: its first marginalia, required for a heart that makes. */
		peer_notes: PrologueCardAssetText[];
	},
): Promise<PrologueClaimOutcome> {
	return apiFetch(`/tables/${gameID}/prologue/choose`, {
		method: 'POST',
		body: JSON.stringify(body),
	});
}

export function getPrologueCardSuggestions(
	gameID: string | number,
	suit: string,
): Promise<{ suggestions: string[]; asset_type: string }> {
	return apiFetch(`/tables/${gameID}/prologue/card-suggestions?suit=${encodeURIComponent(suit)}`);
}

/**
 * Type-keyed example strings for player-authored asset text, with anything
 * already in play filtered out. kind='name' suggests asset names; 'marginalia'
 * suggests marginalia. Returns up to 3 (fewer when the unused pool is small).
 */
export function getAssetSuggestions(
	gameID: string | number,
	assetType: AssetType,
	kind: 'name' | 'marginalia',
): Promise<{ suggestions: string[]; asset_type: string }> {
	return apiFetch(`/tables/${gameID}/asset-suggestions?asset_type=${encodeURIComponent(assetType)}&kind=${kind}`);
}

/**
 * Creates the ≤3p closing-step extra peer. `titleText` is the wording of the
 * title marginalia the peer is stamped with — the player's own phrasing of the
 * claimed title, as in the Shake-Up title claim. Omit or pass '' to fall back
 * to the title's display name.
 */
export function createExtraPeer(
	gameID: string | number,
	titleID: string,
	peerText: string,
	titleText = '',
): Promise<{ asset: Asset }> {
	return apiFetch(`/tables/${gameID}/prologue/extra-peer`, {
		method: 'POST',
		body: JSON.stringify({ tile_id: titleID, peer_text: peerText, title_text: titleText }),
	});
}

// ── The closing ──────────────────────────────────────────────────────────────

export type PrologueTrack = 'power' | 'knowledge' | 'esteem';

/** The Prologue's board as the server computed it: every player's points on every track and the order
 *  they rank in, the same for every viewer and free of any sealed track (standing.ts). */
export interface PrologueStanding {
	/** The claims it counts. It only grows, so an older standing is told from a newer one. */
	claims_made: number;
	/** One entry per player: their points on each track, before the display base. */
	totals: { player_id: number; power: number; knowledge: number; esteem: number }[];
	/** Each track's players, highest points first, level players parted by whose last claim came first. */
	ranked: Record<PrologueTrack, number[]>;
}

export interface ExtraPeer {
	player_id: number;
	/** The title's fixed tile id (PrologueChoice.id on the titles sheet). */
	tile_id: string;
	asset_id: number;
}

export interface ClosingReady {
	player_id: number;
	ready: boolean;
}

/** What one player scored on one track when the rankings were written: raw points, which can be
 *  negative (the screens add 100). */
export interface PrologueScore {
	player_id: number;
	track: PrologueTrack;
	points: number;
}

export interface PrologueClosingState {
	extra_peers: ExtraPeer[];
	closing_ready: ClosingReady[];
	scores: PrologueScore[];
}

export function getPrologueClosingState(gameID: string | number): Promise<PrologueClosingState> {
	return apiFetch(`/tables/${gameID}/prologue/closing-state`);
}

export function setClosingReady(gameID: string | number, ready: boolean): Promise<{ ready: boolean }> {
	return apiFetch(`/tables/${gameID}/prologue/closing-ready`, {
		method: 'POST',
		body: JSON.stringify({ ready }),
	});
}
