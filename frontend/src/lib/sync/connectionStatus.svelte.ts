// connectionStatus.svelte.ts — whether the table's live connection is down, for
// the strip at the very top of the screen.
//
// The table page owns the connection (createConnection in lib/sync/ws.ts), so it is
// the only place that knows it dropped. The warning that says so is drawn by
// routes/+layout.svelte, above the update banner, because it is about the app
// and not about one pane: so the page publishes into this module and the layout
// reads from it. Nothing else sets it. Only the table page has a socket, so on
// the profile, sign-in and lobby pages the state is never raised, and the
// warning never shows there.
//
// Whoever publishes must clear on the way out (`clearConnection`, from the
// page's onDestroy), or the warning follows the player to the next page, and
// its retry points at a connection that has been shut down. Moving between two
// tables is a way out too: +layout.svelte keys the page on the route's id, so
// the old table is destroyed (and clears this) before the new one mounts.

export const connectionStatus = $state<{
	/** ws.ts has reported the connection down for long enough to matter. */
	down: boolean;
	/** Asks the connection to try again now. Null when no table page is mounted. */
	retry: (() => void) | null;
}>({ down: false, retry: null });

/** A table page opened a connection: this is how to ask it to retry. */
export function publishConnection(retry: () => void): void {
	connectionStatus.retry = retry;
	connectionStatus.down = false;
}

/** ws.ts's `onStatus`: the connection went down (long enough to say so) or is live. */
export function setConnectionDown(down: boolean): void {
	connectionStatus.down = down;
}

/** The table page is going away; nothing is connected any more. */
export function clearConnection(): void {
	connectionStatus.retry = null;
	connectionStatus.down = false;
}
