import { apiFetch } from './client';
import type { PrologueClaimOutcome, PrologueRoundState } from '#lib/prologue/claimApply.js';
import type { SlotOutcome } from '#lib/prologue/choosing.js';
import type {
	PrologueSheet,
	PrologueClaim,
	PlayerCardRow,
	PrologueSlotAnyRow,
	PrologueSheetType,
	AssetType,
	Asset,
} from './types';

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
): Promise<{ cards: PlayerCardRow[]; slot_anys: PrologueSlotAnyRow[] }> {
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

// ── Phase 4b: max-commitment prologue ranking ────────────────────────────────

export type PrologueTrack = 'power' | 'knowledge' | 'esteem';

/** One ANY placed on a track: a heart card, or (slot) a rank that came with no asset. The
 *  two id spaces are separate, so identity is (slot, card_id): see rankKey in refund.ts. */
export interface CommittedHeart {
	player_id: number;
	track: PrologueTrack;
	/** The heart card's row, or the no-asset rank's row when `slot` is set. */
	card_id: number;
	slot: boolean;
}

export interface TrackDone {
	player_id: number;
	track: PrologueTrack;
	done: boolean;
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

export interface PrologueRankingState {
	committed: CommittedHeart[];
	done: TrackDone[];
	extra_peers: ExtraPeer[];
	closing_ready: ClosingReady[];
}

export function getPrologueRankingState(gameID: string | number): Promise<PrologueRankingState> {
	return apiFetch(`/tables/${gameID}/prologue/ranking-state`);
}

export function commitTrackHearts(
	gameID: string | number,
	track: PrologueTrack,
	cardIDs: number[],
	slotAnyIDs: number[] = [],
): Promise<{ track: PrologueTrack; card_ids: number[]; slot_any_ids: number[] }> {
	return apiFetch(`/tables/${gameID}/prologue/committed-hearts`, {
		method: 'POST',
		body: JSON.stringify({ track, card_ids: cardIDs, slot_any_ids: slotAnyIDs }),
	});
}

export function setPrologueDone(
	gameID: string | number,
	track: PrologueTrack,
	done: boolean,
): Promise<{ track: PrologueTrack; done: boolean }> {
	return apiFetch(`/tables/${gameID}/prologue/done`, {
		method: 'POST',
		body: JSON.stringify({ track, done }),
	});
}

export function setClosingReady(gameID: string | number, ready: boolean): Promise<{ ready: boolean }> {
	return apiFetch(`/tables/${gameID}/prologue/closing-ready`, {
		method: 'POST',
		body: JSON.stringify({ ready }),
	});
}
