// appBadge.ts — the number on the installed app's icon: how many tables are
// waiting on the player (owner, 2026-12-12). Never pings or new things.
//
// Two callers. The service worker sets it from the count each push carries
// (pushReceived.ts), and the profile page from the table list it already has.
// The table page knows only its own game, so it sets nothing: after a move the
// number waits for the next push or profile visit.

/** The Badging API, on `navigator` in a page and in a service worker alike.
 *  Both are absent where the browser doesn't have it. */
export interface BadgeTarget {
	setAppBadge?: (count: number) => Promise<void>;
	clearAppBadge?: () => Promise<void>;
}

/** Puts count on the app icon, or clears it at 0. Never throws: a browser may
 *  lack the API or refuse the call, and a badge is not worth an error. */
export async function setBadge(count: number, target: BadgeTarget = navigator): Promise<void> {
	try {
		if (count > 0) await target.setAppBadge?.(count);
		else await target.clearAppBadge?.();
	} catch {
		// Left as it was; the next push or profile visit tries again.
	}
}
