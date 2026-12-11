// sheetsRead.ts — taking a Prologue sheets read into PrologueView's picture of the table.
//
// The read carries the claims, the hands and the round state, one picture of the table at the moment
// the server answered. A response that lands after a newer claim event must not roll the claims or
// hands back, so each is replaced only when the read is not older than what the view already holds.
// What the view holds is its own claims, not the round store's count: the store is also moved by the
// table's `/state` and by turn events, which carry no claims, so a read older than the store but
// newer than the claims still has to fill them (on first mount the claims are empty and the store
// may already know a later count). The store keeps its own newest-wins rule for the round state.

import type { PlayerCardRow } from '#lib/api/index.js';
import { hasRoundState, type PrologueRoundState } from './claimApply.js';
import type { RoundStore } from './roundStore.svelte.js';

/** Hand the read's round state to the store, and say whether the claims and hands that came with
 *  it replace the view's: true unless the read lists fewer claims than the view already holds. An
 *  equal count is taken (the same moment again).
 *
 *  The count compared is the read's own claim list, not its `claims_made`: the server lists the
 *  claims and counts them in separate queries, so a claim landing between the two leaves a list of
 *  N beside a count of N+1. A socket-applied claim already in the view would then lose to that
 *  list on the strength of the count, and the claim would vanish until the next reload. What
 *  replaces the view's claims is the list, so the list is what is compared. */
export function takeSheetsRead(
	rounds: RoundStore,
	heldClaimCount: number,
	read: PrologueRoundState & { claims: readonly unknown[] },
): boolean {
	rounds.apply(read);
	return read.claims.length >= heldClaimCount;
}

/** The claimer's own claim reply carries the round state (the socket echo does not): giving it to the
 *  store moves the title bar and the screens at once, and a dropped socket loses nothing. A reply
 *  from a server that predates the round state carries none and changes nothing. */
export function takeClaimReply(rounds: RoundStore, reply: unknown): void {
	if (hasRoundState(reply)) rounds.apply(reply);
}

/** What a read older than the view's claims may still give: the tracks a round's end made public. The
 *  cards read is per viewer and only ever reveals more (a track is NULL until its round ends and never
 *  goes back), so a track on an older read is true now. It is matched to the card the view holds by the
 *  claim that brought it to its holder, so a take that has since moved the card on is never given the
 *  old holder's track. Without this, a round-change refetch that loses the race with a claim event
 *  would be dropped whole and never retried, and every peer of the round just ended would count
 *  nowhere until the next round ends. Returns the same array when nothing is revealed. */
export function mergeRevealedTracks(held: PlayerCardRow[], read: PlayerCardRow[]): PlayerCardRow[] {
	const key = (c: PlayerCardRow) => `${c.card_suit}|${c.card_value}`;
	const byKey = new Map(read.filter((c) => c.peer_track).map((c) => [key(c), c]));
	let changed = false;
	const next = held.map((c) => {
		if (c.peer_track) return c;
		const seen = byKey.get(key(c));
		if (!seen || seen.player_id !== c.player_id || seen.moved_choice_id !== c.moved_choice_id) return c;
		changed = true;
		return { ...c, peer_track: seen.peer_track };
	});
	return changed ? next : held;
}
