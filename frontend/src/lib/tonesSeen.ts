// tonesSeen.ts — "has a tone changed since I looked?", in one place.
//
// The Tones row in the chat header wears the blue dot when someone changes a tone
// (ruled 2026-12-04). It is the Laws/Rumors dot's shape (lawsRumorsSeen.ts): the
// server keeps a marker per player, the highest tone `rev` they have seen
// (migration 068), and each topic carries a `rev` drawn when it is added and
// again whenever its status really changes. A tone has changed since the player
// looked exactly when some topic's rev is above the marker.
//
// What the dot does NOT do, by ruling:
//   - roll up: the Chat tab's and column name's dots stay for messages only;
//   - say who or what changed: tones are anonymous, so a rev is a bare counter;
//   - light for the lock (the lock is not an event), or on the lobby's and the
//     closing stage's rows (only the header row wears it).
//
// Pure: no Svelte, no fetches.

/** What this file needs of a topic: ToneTopic satisfies it. `rev` is absent from
 *  a server that predates migration 068, which reads as 0 (nothing changed). */
export interface RevisionedTopic {
	rev?: number;
}

/** The newest tone revision the page knows of. 0 when nothing has changed yet. */
export function topToneRev(topics: readonly RevisionedTopic[]): number {
	let top = 0;
	for (const t of topics) if ((t.rev ?? 0) > top) top = t.rev ?? 0;
	return top;
}

/** The Tones row's dot: a tone changed after the marker. `seen` is null until the
 *  first load has said and undefined from a server that doesn't send it; neither
 *  lights a dot (nothing is known to be unseen). */
export function tonesDot(topics: readonly RevisionedTopic[], seen: number | null | undefined): boolean {
	return seen != null && topToneRev(topics) > seen;
}

/** The marker to report while the Tones sheet is on screen: the newest revision it
 *  is showing, or null when there is nothing to report (nothing above the marker,
 *  where a request would change nothing). The server clamps and never moves a
 *  marker back, so reporting more than needed is harmless; reporting less than
 *  shown would leave a dot behind. */
export function tonesSeenThrough(topics: readonly RevisionedTopic[], seen: number | null | undefined): number | null {
	if (seen == null) return null;
	const top = topToneRev(topics);
	return top > seen ? top : null;
}

/** Whether the player's own tone write may move the marker to its revision.
 *
 *  A write that moved the marker unconditionally would also swallow other
 *  players' earlier changes the player has not seen (revs 7 and 8 unseen, own
 *  write draws 9, marker jumps to 9). It may move it when the Tones sheet is open
 *  (everything up to now is on screen, and a change is made inside it), or when
 *  nothing was unseen just before the write (`dotBefore` false). If a dot was
 *  lit and the sheet is shut, the write leaves the marker alone and the dot
 *  stays for what really is unseen. */
export function ownWriteMovesMarker(sheetOpen: boolean, dotBefore: boolean): boolean {
	return sheetOpen || !dotBefore;
}

/** Whether a dot was lit just before the player's own write to `topicID` landed,
 *  not counting that topic. Its own broadcast can reach the page before the PUT's
 *  response does, which puts the player's own write above their marker and would
 *  read as "something unseen", so the write would leave their own dot lit. Other
 *  topics still count: those are other players' changes. The server names no
 *  sender and none is needed: the page knows which topic it just wrote. */
export function dotBeforeOwnWrite<T extends RevisionedTopic & { id: number }>(
	topics: readonly T[],
	topicID: number,
	seen: number | null | undefined,
): boolean {
	return tonesDot(
		topics.filter((t) => t.id !== topicID),
		seen,
	);
}

/** The topic list with one topic's revision raised to `rev` (never lowered: a
 *  slow echo of an older write must not walk it back). Returns `topics` itself
 *  when nothing moved. */
export function withToneRev<T extends RevisionedTopic & { id: number }>(
	topics: T[],
	topicID: number,
	rev: number | undefined,
): T[] {
	if (rev === undefined) return topics;
	const t = topics.find((x) => x.id === topicID);
	if (!t || (t.rev ?? 0) >= rev) return topics;
	return topics.map((x) => (x.id === topicID ? { ...x, rev } : x));
}
