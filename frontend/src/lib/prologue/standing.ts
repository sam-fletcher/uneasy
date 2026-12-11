// standing.ts — the Prologue's board as the server sends it.
//
// The server alone computes every player's points on every track and the order they rank in (the tie
// rule included): it sends them on every event that moves a number and on the cards read, and the
// client draws what it is sent. This file only holds the latest one and turns it into what the board
// draws. Nothing here scores a card (RULINGS, "The board is live, and the same for everyone"; the
// computation is game/prologue_points.go).
//
// A standing is the same for every viewer and shows no sealed peer's track: a peer gained in the open
// round adds nothing until its round ends, so a total reveals nothing only its holder may see.

import type { PrologueStanding, PrologueTrack } from '#lib/api/index.js';
import { POINT_TRACKS, type TrackTotals } from './points.js';

/** Whether a payload carries a standing (a server that predates it sends none). */
export function hasStanding(d: unknown): d is PrologueStanding {
	if (!d || typeof d !== 'object') return false;
	const o = d as Partial<PrologueStanding>;
	return typeof o.claims_made === 'number' && Array.isArray(o.totals) && !!o.ranked && typeof o.ranked === 'object';
}

/**
 * The standing to hold after `incoming` arrives. Two claims' events can reach a client in either order,
 * and a cards read can land after a newer claim event, so a standing counting fewer claims than the one
 * held is ignored; an equal count is the same moment and is taken. An incoming that is no standing
 * changes nothing.
 */
export function newerStanding(held: PrologueStanding | null, incoming: unknown): PrologueStanding | null {
	if (!hasStanding(incoming)) return held;
	if (held && incoming.claims_made < held.claims_made) return held;
	return incoming;
}

/** The board before any standing has arrived: everyone at nothing, in id order, which is what the server
 *  sends before anyone has claimed (level players with no claim sort by id). */
export function emptyStanding(playerIDs: number[]): PrologueStanding {
	const ids = [...playerIDs].sort((a, b) => a - b);
	return {
		claims_made: 0,
		totals: ids.map((player_id) => ({ player_id, power: 0, knowledge: 0, esteem: 0 })),
		ranked: { power: ids, knowledge: ids, esteem: ids },
	};
}

/** Each player's points, by player id, for the board to look up. */
export function totalsByPlayer(standing: PrologueStanding): Map<number, TrackTotals> {
	return new Map(
		standing.totals.map((t) => [t.player_id, { power: t.power, knowledge: t.knowledge, esteem: t.esteem }]),
	);
}

/** Each track's players, highest points first, as the server ranked them. */
export function rankedTracks(standing: PrologueStanding): Record<PrologueTrack, number[]> {
	const out = {} as Record<PrologueTrack, number[]>;
	for (const t of POINT_TRACKS) out[t] = standing.ranked[t] ?? [];
	return out;
}
