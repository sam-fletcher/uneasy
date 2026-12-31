// A page that redirects after its check stays loading until it has left, so the loading
// title stays up rather than give way to a half-drawn page (docs/style/loading-title.md).
// The destination's code can hang, though, and the title gives nothing to tap, so the
// wait has an end.

export const LEAVE_MS = 10_000;

/** Waits for a redirect, but no longer than `LEAVE_MS`. Past that the page goes on as if
 *  it had never waited and draws what it has; the redirect still lands if its code comes.
 *  A redirect that fails still throws. */
export async function leaveWithin(leaving: Promise<unknown>): Promise<void> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		await Promise.race([leaving, new Promise<void>((done) => (timer = setTimeout(done, LEAVE_MS)))]);
	} finally {
		clearTimeout(timer);
	}
}
