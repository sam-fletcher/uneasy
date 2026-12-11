// claimApply.ts — apply a prologue claim to the client's projection in place.
//
// A claim used to trigger three full reloads on the claimer's screen (one per
// WebSocket echo, one on the HTTP reply) and two on everyone else's — ten and
// six requests respectively, each paying the production round-trip floor. The
// server now sends everything a claim changes about the sheets and hands in
// the `prologue.choice_claimed` payload (and the same body in the POST reply),
// so both are applied here and nothing is refetched. Assets arrive on their
// own asset.created / asset.taken events, handled by the table page.

import type {
	PlayerCardRow,
	PrologueClaim,
	PrologueSheetType,
	PrologueSlotAnyRow,
	PrologueTakeRow,
} from '#lib/api/index.js';

/** Where the Prologue's rounds stand, as the sheets read, the claim reply and the
 *  `prologue.turn_advanced` event all carry it. Three rounds, everyone claiming at once:
 *  `claimant_ids` are the players with no claim yet in the open round, and `round` is
 *  that round (1–3; 0 once everyone has claimed in all of them and the game moves on).
 *  `claims_made` only ever grows, so a snapshot older than the one held (two claims'
 *  events can arrive in either order) is told apart and ignored (RoundStore.apply). */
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

/** The claim facts the server sends: WS payload and POST reply share it.
 *  `cards` is the hand rows for the choice's cards after the claim; a
 *  server that predates it omits the field, which is the fallback signal. */
export interface PrologueClaimOutcome {
	player_id: number;
	sheet_type: PrologueSheetType;
	tile_id: string;
	turn_number: number;
	cards?: PlayerCardRow[] | null;
	/** The claim's own row id: where the claim sits in the order claims were made (level players rank by it). */
	claim_id?: number;
	/** The ranks the claim kept with no asset, one per ANY slot. */
	slot_anys?: PrologueSlotAnyRow[] | null;
	/** The assets the claim took, one per take: each scores 5 for the player it was taken from. */
	takes?: PrologueTakeRow[] | null;
	/** Present on the POST reply only (the WS turn marker is its own event): the round state
	 *  as the claim left it, see PrologueRoundState. `current_player_id` is the one-at-a-time
	 *  shape for old clients and is not read. */
	current_player_id?: number | null;
	round?: number;
	claimant_ids?: number[];
	claims_made?: number;
}

/** Whether the outcome carries enough to apply locally. A payload without the claim's id, its
 *  no-asset slots or its takes (a server that predates them) is not: the board's numbers need
 *  all three, so the caller falls back to a reload. */
export function isApplicableClaim(d: unknown): d is PrologueClaimOutcome & {
	cards: PlayerCardRow[];
	claim_id: number;
	slot_anys: PrologueSlotAnyRow[];
	takes: PrologueTakeRow[];
} {
	if (!d || typeof d !== 'object') return false;
	const o = d as Partial<PrologueClaimOutcome>;
	return (
		typeof o.player_id === 'number' &&
		typeof o.sheet_type === 'string' &&
		typeof o.tile_id === 'string' &&
		Array.isArray(o.cards) &&
		typeof o.claim_id === 'number' &&
		Array.isArray(o.slot_anys) &&
		Array.isArray(o.takes)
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

/** Add each incoming take not yet held, matched by row id (the claimer sees one claim twice). */
export function applyTakes(held: PrologueTakeRow[], incoming: PrologueTakeRow[]): PrologueTakeRow[] {
	const seen = new Set(held.map((t) => t.id));
	const fresh = incoming.filter((t) => !seen.has(t.id));
	return fresh.length === 0 ? held : [...held, ...fresh];
}

/** A peer's track is sealed, so the claim's broadcast carries none (the server strips it from every
 *  row), and the claimer receives their own broadcast as well as the reply that has their pick.
 *  Whichever lands second must not wipe it: an incoming row with no track keeps the one held for the
 *  same card, but only if it is the same claim by the same holder. A take by another player moves
 *  the card to a new claim, so a stale track never survives it. */
function keepTrack(held: PlayerCardRow | undefined, incoming: PlayerCardRow): PlayerCardRow {
	if (!held || incoming.peer_track || !held.peer_track) return incoming;
	const sameClaim = held.player_id === incoming.player_id && held.moved_choice_id === incoming.moved_choice_id;
	return sameClaim ? { ...incoming, peer_track: held.peer_track } : incoming;
}

/** Replace the rows for each incoming card (matched by suit+value, which is
 *  unique per table) and append any not yet seen. A take moves an existing
 *  row to a new holder; a make adds one. A row keeps its sealed track across a
 *  re-sent copy of the same claim (keepTrack). */
export function applyCards(cards: PlayerCardRow[], incoming: PlayerCardRow[]): PlayerCardRow[] {
	if (incoming.length === 0) return cards;
	const key = (c: PlayerCardRow) => `${c.card_suit}|${c.card_value}`;
	const byKey = new Map(incoming.map((c) => [key(c), c]));
	const next = cards.map((c) => {
		const row = byKey.get(key(c));
		return row ? keepTrack(c, row) : c;
	});
	const seen = new Set(cards.map(key));
	for (const c of incoming) if (!seen.has(key(c))) next.push(c);
	return next;
}
