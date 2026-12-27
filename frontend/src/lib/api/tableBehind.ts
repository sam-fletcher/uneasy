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
// lists them). Every other move of a plan's, its preparation included, asks for itself
// (`afterFailedMove`, #lib/plans/stepError), which also waits for the load. A form outside the plans only
// shows the error unless it says otherwise.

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
