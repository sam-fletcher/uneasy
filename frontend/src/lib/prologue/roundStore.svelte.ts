// roundStore.svelte.ts — where the Prologue's round lives on the client: one value per table.
//
// The round (which of the three it is, who still has to claim in it, how many claims have been
// made) used to be held twice, once by the table page for the title bar and once by PrologueView
// for its screens, with a callback and a window event keeping the two in step. That one smell
// caused a title that flashed "Asset Creation" on the last claim, a title that did not move after
// the claimer's own reply, a reload that rolled the round back, and a duplicate declaration. It is
// held here once. The page, the title bar, PrologueView and the retinue read it; everything that
// learns a round state hands it to `apply`: the table's `/state`, the sheets read, the claim
// reply, and the `prologue.turn_advanced` event.
//
// Why a store the page owns and PrologueView reads, rather than a value PrologueView binds
// upward: the title bar is outside PrologueView and must have the round from the first paint
// (before PrologueView has mounted, and from a cached snapshot), and a bound value is only
// written once the view has run.

import type { PrologueRoundState } from './claimApply.js';

/** What the page's cache keeps: the state as the server sent it, and the title's round, apart. The
 *  title's round can be one the server no longer calls open (round 0 after the last claim), and the
 *  screens must never be handed it as if the server had said so. */
export interface RoundSnapshot {
	state: PrologueRoundState;
	titleRound: number;
}

export class RoundStore {
	/** The newest snapshot heard, as the server sent it (round 0 once the choosing is over). Null
	 *  until the first one. */
	#held = $state<PrologueRoundState | null>(null);
	/** The round the title bar names. The claim that ends the last round sends round 0 a beat
	 *  before the ranking step changes, and a title with no round and no ranking step to name
	 *  falls back to the retired "Asset Creation"; so a 0 keeps the round already shown. */
	#titleRound = $state(0);

	/** The newest snapshot (round 0 = no round open). The screens read this. */
	get state(): PrologueRoundState {
		return this.#held ?? { round: 0, claimant_ids: [], claims_made: 0 };
	}

	/** The round for the title bar and the marginalia cap: the last one that was open, until
	 *  ranking names the title instead. 0 while unknown. */
	get titleRound(): number {
		return this.#titleRound;
	}

	/** Take `incoming` if it is not older than what is held; true if it was taken.
	 *
	 *  The order is `claims_made`, which only ever grows. Two claims' events reach a client in
	 *  either order, and the claimer's HTTP reply and its own WebSocket echo in either order too;
	 *  whichever lands last, the one with more claims made wins, so a stale event or a slow
	 *  reload can never roll the round back. An equal count is taken: it is the same moment
	 *  again (the reply after its echo, a reload of the same state), so the result is identical.
	 *
	 *  The caller learns whether it won so a payload that rides with the state (the sheets
	 *  read's claims and cards) can be dropped with it. */
	apply(incoming: PrologueRoundState): boolean {
		const held = this.#held;
		if (held && incoming.claims_made < held.claims_made) return false;
		// A copy of the three fields: the sheets read and the claim reply carry much more.
		this.#held = {
			round: incoming.round,
			claimant_ids: incoming.claimant_ids,
			claims_made: incoming.claims_made,
		};
		if (incoming.round > 0 || this.#titleRound === 0) this.#titleRound = incoming.round;
		return true;
	}

	/** Replace everything with a state that is the server's own word (a test's seed), the title
	 *  following its round. Not a merge: a restore is not a newer fact about the table. `null`
	 *  forgets it all. */
	seed(state: PrologueRoundState | null) {
		this.#held = state;
		this.#titleRound = state?.round ?? 0;
	}

	/** What the page's cache keeps, or null if no state was ever heard. */
	snapshot(): RoundSnapshot | null {
		return this.#held ? { state: { ...this.#held }, titleRound: this.#titleRound } : null;
	}

	/** Put a `snapshot()` back: the state and the title's round each where they were, so the
	 *  screens read the server's round exactly as it was sent and the title keeps its own. */
	restore(snapshot: RoundSnapshot | null) {
		this.#held = snapshot ? { ...snapshot.state } : null;
		this.#titleRound = snapshot?.titleRound ?? 0;
	}
}
