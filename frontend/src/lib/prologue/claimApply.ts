// claimApply.ts — apply a prologue claim to the client's projection in place.
//
// A claim used to trigger three full reloads on the claimer's screen (one per
// WebSocket echo, one on the HTTP reply) and two on everyone else's — ten and
// six requests respectively, each paying the production round-trip floor. The
// server now sends everything a claim changes about the sheets and hands in
// the `prologue.choice_claimed` payload (and the same body in the POST reply),
// so both are applied here and nothing is refetched. Assets arrive on their
// own asset.created / asset.taken events, handled by the table page.

import type { PlayerCardRow, PrologueClaim, PrologueSheetType, PrologueSlotAnyRow } from '#lib/api/index.js';

/** Where the Prologue's rounds stand, as the sheets read, the claim reply and the
 *  `prologue.turn_advanced` event all carry it. Three rounds, everyone claiming at once:
 *  `claimant_ids` are the players with no claim yet in the open round, and `round` is
 *  that round (1–3; 0 once everyone has claimed in all of them and the game moves on).
 *  `claims_made` only ever grows, so a snapshot older than the one held (two claims'
 *  events can arrive in either order) is told apart and ignored. */
export interface PrologueRoundState {
	round: number;
	claimant_ids: number[];
	claims_made: number;
}

/** Whether a payload carries the round state (a server that predates it does not). */
export function hasRoundState(d: unknown): d is PrologueRoundState {
	if (!d || typeof d !== 'object') return false;
	const o = d as Partial<PrologueRoundState>;
	return typeof o.round === 'number' && Array.isArray(o.claimant_ids) && typeof o.claims_made === 'number';
}

/** The round state to hold after `incoming` arrives: the newer of the two. An equal count is
 *  taken (a reload of the same moment), an older one is not. */
export function newerRoundState(held: PrologueRoundState, incoming: PrologueRoundState): PrologueRoundState {
	return incoming.claims_made >= held.claims_made ? incoming : held;
}

/** The round state the table page holds for the title bar: `held` is null until the first
 *  one arrives (the table's state, or a turn event), and after that the newer of the two.
 *
 *  The claim that ends the last round sends round 0 ("no round is open") a beat before the
 *  ranking step changes, and until it does the title has no ranking step to name, so a 0 would
 *  drop it to the retired "Asset Creation". A 0 therefore keeps the round already held (the
 *  count and the claimants still move on, so an older event is still told apart); the ranking
 *  title takes over from `prologue_ranking_step` as before. */
export function adoptRoundState(held: PrologueRoundState | null, incoming: PrologueRoundState): PrologueRoundState {
	if (!held) return incoming;
	const next = newerRoundState(held, incoming);
	return next.round === 0 && held.round > 0 ? { ...next, round: held.round } : next;
}

/** The claim facts the server sends: WS payload and POST reply share it.
 *  `cards` is the hand rows for the choice's cards after the claim; a
 *  server that predates it omits the field, which is the fallback signal. */
export interface PrologueClaimOutcome {
	player_id: number;
	sheet_type: PrologueSheetType;
	tile_id: string;
	turn_number: number;
	cards?: PlayerCardRow[] | null;
	/** The claim's own row id: where the claim sits in the ranking's tie ladder (see refund.ts). */
	claim_id?: number;
	/** The ranks the claim kept with no asset, one per ANY slot. */
	slot_anys?: PrologueSlotAnyRow[] | null;
	/** Present on the POST reply only (the WS turn marker is its own event): the round state
	 *  as the claim left it, see PrologueRoundState. `current_player_id` is the one-at-a-time
	 *  shape for old clients and is not read. */
	current_player_id?: number | null;
	round?: number;
	claimant_ids?: number[];
	claims_made?: number;
}

/** Whether the outcome carries enough to apply locally. A payload without the claim's id or
 *  its no-asset ranks (a server that predates them) is not: the ranking projection needs
 *  both, so the caller falls back to a reload. */
export function isApplicableClaim(
	d: unknown,
): d is PrologueClaimOutcome & { cards: PlayerCardRow[]; claim_id: number; slot_anys: PrologueSlotAnyRow[] } {
	if (!d || typeof d !== 'object') return false;
	const o = d as Partial<PrologueClaimOutcome>;
	return (
		typeof o.player_id === 'number' &&
		typeof o.sheet_type === 'string' &&
		typeof o.tile_id === 'string' &&
		Array.isArray(o.cards) &&
		typeof o.claim_id === 'number' &&
		Array.isArray(o.slot_anys)
	);
}

/** Upsert one claim, keyed by sheet+tile id. Re-seeing a claim (the WS echo
 *  and the HTTP reply both carry it) is a no-op rather than a duplicate. */
export function applyClaim(claims: PrologueClaim[], claim: PrologueClaim): PrologueClaim[] {
	const same = (c: PrologueClaim) => c.sheet_type === claim.sheet_type && c.tile_id === claim.tile_id;
	const idx = claims.findIndex(same);
	if (idx === -1) return [...claims, claim];
	const next = claims.slice();
	next[idx] = claim;
	return next;
}

/** Add each incoming no-asset rank not yet held, matched by row id (the claimer sees one claim
 *  twice: the socket echo and the HTTP reply). */
export function applySlotAnys(held: PrologueSlotAnyRow[], incoming: PrologueSlotAnyRow[]): PrologueSlotAnyRow[] {
	const seen = new Set(held.map((s) => s.id));
	const fresh = incoming.filter((s) => !seen.has(s.id));
	return fresh.length === 0 ? held : [...held, ...fresh];
}

/** Replace the rows for each incoming card (matched by suit+value, which is
 *  unique per table) and append any not yet seen. A take moves an existing
 *  row to a new holder; a make adds one. */
export function applyCards(cards: PlayerCardRow[], incoming: PlayerCardRow[]): PlayerCardRow[] {
	if (incoming.length === 0) return cards;
	const key = (c: PlayerCardRow) => `${c.card_suit}|${c.card_value}`;
	const byKey = new Map(incoming.map((c) => [key(c), c]));
	const next = cards.map((c) => byKey.get(key(c)) ?? c);
	const seen = new Set(cards.map(key));
	for (const c of incoming) if (!seen.has(key(c))) next.push(c);
	return next;
}
