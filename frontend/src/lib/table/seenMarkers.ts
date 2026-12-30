// seenMarkers.ts — keeping a player's "new to me" markers in step across devices.
//
// The server keeps five per-player markers that drive the blue dots: the
// highest law rev seen, the highest rumor rev seen, the newest chat post
// read, the last rank update seen (the podium's dot), and the highest tone rev
// seen (the Tones row's dot). Each device holds its
// own copy, set when the table loads and moved when the player reads something
// there. Reading on another device moves the server's copy, and nothing pushes
// that here (it is private to the player, so it is not a table-wide event), so a
// tab that stays open keeps a dot the player already cleared elsewhere. The page
// re-reads the markers when the player comes back to it (see
// ConnectionOptions.onForeground in ws.ts) and folds the reply in with this.
//
// Pure: no Svelte, no fetches.

import type { SeenMarkersReply } from '#lib/api/index.js';

/** A page's copy of the markers. `laws` and `rumors` are null until the first
 *  load has said (so nothing lights up for a marker nobody has read yet). */
export interface SeenMarkers {
	laws: number | null;
	rumors: number | null;
	chat: number;
	/** The last rank update seen: null = none, undefined = not known (not loaded,
	 *  or a server that doesn't send it). See advanceRankingsMarker. */
	rankings?: number | null;
	/** The highest tone revision seen (the Tones row's dot): null until the first
	 *  load has said, undefined from a server that doesn't send it. */
	tones?: number | null;
}

/** Folds a tones marker the server reported into the page's copy, forward only
 *  like the others. An unknown incoming value (a server that predates the marker)
 *  changes nothing; a marker nobody has loaded takes the server's. */
export function advanceTonesMarker(
	current: number | null | undefined,
	incoming: number | undefined,
): number | null | undefined {
	if (incoming === undefined) return current;
	return current == null ? incoming : Math.max(current, incoming);
}

/** Folds a rank-update marker the server reported into the page's copy, forward
 *  only like the others: an unknown incoming value (a server that predates the
 *  marker) changes nothing; "none seen" fills only a marker nobody has loaded. */
export function advanceRankingsMarker(
	current: number | null | undefined,
	incoming: number | null | undefined,
): number | null | undefined {
	if (incoming === undefined) return current;
	if (incoming === null) return current === undefined ? null : current;
	return current == null ? incoming : Math.max(current, incoming);
}

/** Folds a fresh read into what the page holds. Each marker only ever moves
 *  forward, as on the server: a reply that was in flight while the player read
 *  something here, or one that arrives after a later reply, is older than the
 *  page's copy and must not relight a dot. Returns `current` itself when nothing
 *  moved, so the caller can skip the writes (and the re-render they would cause). */
export function mergeSeenMarkers(current: SeenMarkers, fresh: SeenMarkersReply): SeenMarkers {
	const laws = Math.max(current.laws ?? 0, fresh.laws);
	const rumors = Math.max(current.rumors ?? 0, fresh.rumors);
	const chat = Math.max(current.chat, fresh.last_read_post_id);
	const rankings = advanceRankingsMarker(current.rankings, fresh.rankings);
	const tones = advanceTonesMarker(current.tones, fresh.tones);
	const unmoved =
		laws === current.laws &&
		rumors === current.rumors &&
		chat === current.chat &&
		rankings === current.rankings &&
		tones === current.tones;
	if (unmoved) return current;
	return { laws, rumors, chat, rankings, tones };
}

/** What the page knows about its own dots and markers, for deciding whether a
 *  re-read is worth a request. */
export interface DotState {
	lawsNew: boolean;
	rumorsNew: boolean;
	unreadChat: boolean;
	/** The podium's dot. */
	rankingsNew?: boolean;
	/** The Tones row's dot. */
	tonesNew?: boolean;
	/** The page's Tones marker; null until the first load has said (undefined: an
	 *  older server, which has none to fill). */
	tones?: number | null;
	/** The page's Laws and Rumors markers; null until the first load has said. */
	laws: number | null;
	rumors: number | null;
}

/** Whether asking the server could change anything on screen. A re-read only
 *  ever moves markers forward, and a dot is "something above my marker", so it
 *  can only clear dots: with none lit there is nothing to clear and the request
 *  is skipped. That makes most returns to a phone free, as the page's activity
 *  ping is for the same reason. The exception is a Laws or Rumors marker that
 *  hasn't loaded yet (null), which only a read can fill. */
export function rereadCouldClearADot(s: DotState): boolean {
	return (
		s.lawsNew ||
		s.rumorsNew ||
		s.unreadChat ||
		!!s.rankingsNew ||
		!!s.tonesNew ||
		s.laws === null ||
		s.rumors === null ||
		s.tones === null
	);
}

/** Whether chat counts as on screen for the divider rule (dividerMarkerAfterReread).
 *
 *  A docked Chat column is on screen, but a window that was hidden since the last
 *  re-read was not being looked at, so nobody could be parked on the divider. Only
 *  a Chat that was on screen in a window that stayed visible counts. */
export function chatOnScreenForDivider(paneChat: boolean, hiddenSinceReread: boolean): boolean {
	return paneChat && !hiddenSinceReread;
}

/** Where chat's "N new" divider should sit after a re-read.
 *
 *  The divider is frozen where the window loaded, so that it holds still under a
 *  reader working through the unread run. It moves with the dot only when the
 *  news is that chat's own marker moved on another device, and Chat is off
 *  screen, or the window was hidden (so nobody is parked on it). It compares
 *  the server's marker with this device's own chat marker, not with the merged
 *  one: this device's reading is already in its marker, so a merged comparison
 *  would swallow a divider this device left behind whenever only Laws or Rumors
 *  moved elsewhere. Never moves back. */
export function dividerMarkerAfterReread(
	now: { divider: number; chat: number; chatOnScreen: boolean },
	fresh: SeenMarkersReply,
): number {
	if (now.chatOnScreen) return now.divider;
	if (fresh.last_read_post_id <= now.chat) return now.divider;
	return Math.max(now.divider, fresh.last_read_post_id);
}
