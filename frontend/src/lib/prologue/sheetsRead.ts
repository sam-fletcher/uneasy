// sheetsRead.ts — taking a Prologue sheets read into PrologueView's picture of the table.
//
// The read carries the claims, the hands and the round state, one picture of the table at the moment
// the server answered. A response that lands after a newer claim event must not roll the claims or
// hands back, so each is replaced only when the read is not older than what the view already holds.
// What the view holds is its own claims, not the round store's count: the store is also moved by the
// table's `/state` and by turn events, which carry no claims, so a read older than the store but
// newer than the claims still has to fill them (on first mount the claims are empty and the store
// may already know a later count). The store keeps its own newest-wins rule for the round state.

import { hasRoundState, type PrologueRoundState } from './claimApply.js';
import type { RoundStore } from './roundStore.svelte.js';

/** Hand the read's round state to the store, and say whether the claims and hands that came with
 *  it replace the view's: true unless the read has fewer claims than the view already holds. An
 *  equal count is taken (the same moment again). */
export function takeSheetsRead(rounds: RoundStore, heldClaimCount: number, read: PrologueRoundState): boolean {
	rounds.apply(read);
	return read.claims_made >= heldClaimCount;
}

/** The claimer's own claim reply carries the round state (the socket echo does not): giving it to the
 *  store moves the title bar and the screens at once, and a dropped socket loses nothing. A reply
 *  from a server that predates the round state carries none and changes nothing. */
export function takeClaimReply(rounds: RoundStore, reply: unknown): void {
	if (hasRoundState(reply)) rounds.apply(reply);
}
