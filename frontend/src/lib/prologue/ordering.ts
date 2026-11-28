// ordering.ts — the top player's draft order for the players who put no cards on
// a track (the ordering step).
//
// The draft lives on the client until "Confirm order". It must survive anything
// that reassigns `players` or `rankings` without changing WHO is being ordered (a
// resync, a reconnect, another player's claim echoing back): re-seeding it from
// the default order on each of those snapped the board's dashed outlines back
// while the top player was mid-move. So the draft is seeded again only when the
// track or the set of players being ordered changes.

export interface OrderingDraft {
	/** What the draft was seeded for: the track and the players, ids sorted. */
	key: string;
	/** The players in the order they would take the open ranks. */
	order: number[];
}

/** The identity of what is being ordered. The same two players on the next track
 *  is a new ordering, so the track is part of it. */
export function orderingKey(track: string | null, playerIDs: number[]): string {
	return `${track ?? ''}:${[...playerIDs].sort((a, b) => a - b).join(',')}`;
}

/**
 * The draft to hold now. Returns `draft` itself when it was seeded for the same
 * track and the same players (so a caller can tell nothing changed), otherwise a
 * fresh draft in the default order.
 */
export function reseedOrdering(
	draft: OrderingDraft | null,
	track: string | null,
	playerIDs: number[],
): OrderingDraft {
	const key = orderingKey(track, playerIDs);
	if (draft && draft.key === key) return draft;
	return { key, order: [...playerIDs] };
}
