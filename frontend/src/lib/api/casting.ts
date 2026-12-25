// casting.ts — a call that can open a dice roll, and what the page does when it fails.
//
// A failed one can leave the page behind with nothing coming to say so: the move landed and its answer
// was lost on a silent socket, so the form stayed up and a second tap was refused as already cast; or it
// was refused because the page offered something that is no longer there to do. Every such call goes
// through `canCast`, which tells the table page (a window event, since the api layer knows no page); the
// page loads the table, and the caller still gets the failure and says why.

import { ApiError } from './client';

/** Listened for as `cast_failed` by `useWindowEvents`, which adds the prefix. */
export const CAST_FAILED_EVENT = 'uneasy:cast_failed';

/** Refusals that say the table has moved on from what the page shows: not yours to do, gone, or already
 *  done. A 400 is about what was sent, and says nothing of the table. */
const BEHIND = [403, 404, 409];

/** No answer and the server's own failure count too: the move may have landed. */
const mayBeBehind = (e: unknown) =>
	!(e instanceof ApiError) || e.status === 0 || e.status >= 500 || BEHIND.includes(e.status);

export function canCast<T>(call: Promise<T>): Promise<T> {
	return call.catch((e: unknown) => {
		if (mayBeBehind(e)) globalThis.window?.dispatchEvent(new CustomEvent(CAST_FAILED_EVENT));
		throw e;
	});
}
