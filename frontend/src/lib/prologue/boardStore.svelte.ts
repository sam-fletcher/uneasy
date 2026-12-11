// boardStore.svelte.ts — the Prologue's board, for the title bar's Rankings sheet.
//
// The board is built inside PrologueView (standing.ts, the claims, the cards), because that is where the
// socket's claim events are applied and where the claim and cards reads race each other and are
// reconciled (sheetsRead.ts, newerStanding). The Rankings sheet lives in the title bar, outside it. Two
// ways to give the sheet the board: lift all of that reconciliation to the page, or let PrologueView
// publish what it already holds. This is the second, so there is one place the board is computed and
// one set of rules for which read wins; the sheet reads exactly the board the Play pane draws, and
// cannot disagree with it. It lives in the table's PrologueTable beside the round store for the same
// reason that one does: the title bar must be able to read it, and a value bound upward is only
// written once the view has run. PrologueView stays mounted behind every pane (a pane that is not
// shown is hidden, not removed: ShellColumn), so the board keeps up while the player is in Chat.
//
// WHOSE BOARD. PrologueView publishes the board built from its own reads, which are the real viewer's:
// `cards` carries a peer's track only on the viewer's own rows, whoever's copy the Play pane draws (the
// copy changes `screenPlayerID`, never what was read). The sheet is drawn for `currentPlayerID`, the
// real viewer, so their own sealed peer lands on their own box and everyone else's is the public line.

import type { PrologueScore } from '#lib/api/index.js';
import type { LiveBoard } from '#lib/components/phases/prologue/TrackBoard.svelte';

/** What the view publishes: the live board while it is choosing, the kept scores once it is closing;
 *  never both, and nothing while the live board is not a read of the server's (`ready` is false before
 *  the first read lands and after a failed one, when the view holds only the board of 100s it draws for
 *  want of a standing), so the sheet draws the plain ladder rather than a board of nothing. Its own
 *  function so a test can pin the mode switch: the effect that calls it does not run under
 *  svelte/server. */
export function boardToPublish(args: {
	mode: 'choosing' | 'closing';
	ready: boolean;
	live: LiveBoard;
	scores: PrologueScore[];
}): { live: LiveBoard | null; scores: PrologueScore[] | null } {
	const { mode, ready, live, scores } = args;
	return {
		live: mode === 'choosing' && ready ? live : null,
		scores: mode === 'closing' && scores.length > 0 ? scores : null,
	};
}

export class BoardStore {
	/** The live standing while the rounds run (the choosing); null before the first read, and in the
	 *  closing, where the board is the persisted rankings with `scores`. */
	#live = $state<LiveBoard | null>(null);
	/** What each player scored when the rankings were written (the closing); null until read. */
	#scores = $state<PrologueScore[] | null>(null);
	#refresh: (() => void) | null = null;

	get live(): LiveBoard | null {
		return this.#live;
	}
	get scores(): PrologueScore[] | null {
		return this.#scores;
	}

	/** The view's board as it stands now. Replaces both, never merges: the view has already reconciled
	 *  its reads, and a mode change (choosing → closing) must drop the old one whole. */
	publish(live: LiveBoard | null, scores: PrologueScore[] | null) {
		this.#live = live;
		this.#scores = scores;
	}

	/** A view takes the store: registers how to re-read the board, and gets back the release to call
	 *  when it unmounts. The release unregisters the refresher AND empties the board, but only if this
	 *  view still owns the store. A remount (the page swapping the view for its loading state, an error
	 *  boundary reset) can attach the new view before the old one's teardown runs, and the old view's
	 *  release must not wipe the new view's board: its publish effect would not run again, and the
	 *  sheet would show an empty ladder until the next change. */
	attach(refresh: () => void): () => void {
		this.#refresh = refresh;
		return () => {
			if (this.#refresh !== refresh) return;
			this.#refresh = null;
			this.#live = null;
			this.#scores = null;
		};
	}

	/** Ask the view for a fresh board (as the sheet opens, so one that missed an event, a dropped socket,
	 *  is current by the time anyone reads it). A no-op while no view is attached. The view's own
	 *  reconciliation decides whether the answer is newer than what it holds, so a slow answer cannot
	 *  roll the board back past a claim that landed meanwhile. */
	refresh() {
		this.#refresh?.();
	}
}
