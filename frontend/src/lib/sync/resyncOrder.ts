// resyncOrder.ts
// Which page resync may write what, when two are out at once.
//
// `loadGameState` runs on the first load and on every reconnect, and since a war's hold made it wait up to
// the hand-off's cap for the wars it needs, two can finish in the wrong order: a tab returns to a cost of
// battle with the wars slow, the socket drops again, both costs are paid, and the second resync lands the next
// step while the first, still waiting, then writes the step it read ("Pay the cost of battle", no war panel)
// and nothing says otherwise until a reload.
//
// The rule is the one the page's lists already follow (#lib/sync/listReads, `createNewestReads`), per group of
// what a resync writes, and judged in the tick that writes:
//
//  - It is judged against the newest resync that LANDED, not the newest sent. A newer one that failed
//    brought nothing, so the older one's answer still counts.
//  - The row state also yields to anything else that wrote it since the resync went out (a live
//    `row_state.changed`): the event is as new as the read, and the read's copy was taken before it.
//
// The groups are the round of fields the first answer brings (the game and its phase, the members, the laws and
// the rest) and the row state, which the Main Event writes later, after the reads that can be slow. A
// resync that lands the first group but not the second leaves the second to an older one that was already
// past its first. One whose first answer comes after a newer one's has landed stands down whole: the
// newer one is the later load, and the connection settles it (lib/sync/ws).
//
// Pure (no Svelte), so the page and its tests share one rule.

export function createResyncOrder() {
	let clock = 0;
	let roundLanded = 0;
	let rowLanded = 0;
	let rowChanged = 0;
	return {
		/** A resync is going out: the ticket to land its writes with. */
		send: () => ++clock,
		/** The resync's first answer is in: may it go on? No once a newer one's has landed. */
		landRound(ticket: number): boolean {
			if (ticket < roundLanded) return false;
			roundLanded = ticket;
			return true;
		},
		/** May it write the row state? No when a newer resync has written it, or something else has since the
		 *  resync went out. */
		landRow(ticket: number): boolean {
			if (ticket < rowLanded || rowChanged > ticket) return false;
			rowLanded = ticket;
			return true;
		},
		/** A resync that lands a phase with no row state (the endgame) has brought the answer "none": an older
		 *  one must not write its row state over that. */
		landNoRow(ticket: number): void {
			if (ticket >= rowLanded) rowLanded = ticket;
		},
		/** Something other than a resync wrote the row state (a live `row_state.changed`). */
		rowWritten(): void {
			rowChanged = ++clock;
		},
	};
}
