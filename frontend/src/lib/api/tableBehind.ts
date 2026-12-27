// tableBehind.ts — a move that failed in a way that may have left the page behind, and asking for the
// table when it has.
//
// A refusal saves nothing, so the server sends nothing; and a move that landed with its answer lost on a
// silent socket has nothing left to send either. Reading a few lists again is not enough: the heading and
// the Waiting On bar are drawn from the row state, which only the table's load (and the socket) brings. So
// the page is told (a window event, since the api layer knows no page) and loads the table. The caller
// still gets the failure and says why.
//
// The calls behind a plan's form that can open a dice roll go through `canCast` (tableBehind.test.ts
// lists them). Some other forms ask for themselves (`afterFailedMove`, #lib/plans/stepError), which also
// waits for the load: a decree's council, debate, amend, addendum and enact, a demand's draft, counter,
// retarget and leverage, the introductions after naming, a histories make pick, the answer to a rumor's
// take, and a war's moves. Every other form only shows the error.

import { ApiError } from './client';

/** Listened for as `table_behind` by `useWindowEvents`, which adds the prefix. */
export const TABLE_BEHIND_EVENT = 'uneasy:table_behind';

/** Refusals that say the table has moved on from what the page shows: not yours to do, gone, or already
 *  done. A 400, 412 or 422 is about what was sent, and the step it came from is still the sender's. */
const BEHIND = [403, 404, 409];

/** No answer and the server's own failure count too: the move may have landed. */
export const mayBeBehind = (e: unknown) =>
	!(e instanceof ApiError) || e.status === 0 || e.status >= 500 || BEHIND.includes(e.status);

export function askForTable() {
	globalThis.window?.dispatchEvent(new CustomEvent(TABLE_BEHIND_EVENT));
}

export function canCast<T>(call: Promise<T>): Promise<T> {
	return call.catch((e: unknown) => {
		if (mayBeBehind(e)) askForTable();
		throw e;
	});
}
