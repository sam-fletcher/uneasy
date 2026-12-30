// ws-handlers.ts — the table page's live messages. ./ws/ holds a table of handlers per subject, and the
// re-reads they start: some beside their subject, others in reads.ts, stepReads.ts and rollReads.ts.
// This file joins the tables and is what the page imports from. A handler mutates the page's state
// through a WSContext, whose fields are reactive accessors the page supplies, so assigning one updates
// the screen.

import { EventTypes, type WSMessage } from '#lib/sync/ws.js';
import type { EventType, Handler, WSContext } from './ws/context.js';
import { assetHandlers } from './ws/assets.js';
import { chatHandlers } from './ws/chat.js';
import { endgameHandlers } from './ws/endgame.js';
import { planHandlers } from './ws/plans.js';
import { prologueHandlers } from './ws/prologue.js';
import { recordHandlers } from './ws/record.js';
import { rollHandlers } from './ws/rolls.js';
import { sceneHandlers } from './ws/scene.js';
import { tableHandlers } from './ws/table.js';
import { warHandlers } from './ws/war.js';

export type { WSContext };
export { applyMarginaliaAdded, refetchSecrets } from './ws/assets.js';
export { readEndgame } from './ws/endgame.js';
export { markWrites, refreshProjectedRankings, startListRead, tableReads } from './ws/reads.js';
export { startEditableRead } from './ws/record.js';
export { castRollAnswer, syncActiveRoll, ROLL_FETCH_TRIES, ROLL_RETRY_MS } from './ws/rollReads.js';
export { readActiveScene, readPlans, startResync, stopReadRetries } from './ws/stepReads.js';

// A new subject goes in this list; `as const` keeps each one's keys for the checks below.
const SUBJECTS = [
	assetHandlers,
	chatHandlers,
	endgameHandlers,
	planHandlers,
	prologueHandlers,
	recordHandlers,
	rollHandlers,
	sceneHandlers,
	tableHandlers,
	warHandlers,
] as const;

// The compiler's two checks on that list: each alias below must come to `never`, and the error names the
// message type that does not. (A type written twice in one table is its own error.)
type TypesIn<Table> = Table extends unknown ? keyof Table : never;
type ClaimedTwice<Tables> = Tables extends readonly []
	? never
	: Tables extends readonly [infer First, ...infer Rest]
		? (keyof First & TypesIn<Rest[number]>) | ClaimedTwice<Rest>
		: 'SUBJECTS must be a tuple';
type MustBeNever<T extends never> = T;
/** The socket's own two, which `createConnection` (#lib/sync/ws) takes and never passes on. */
type NeverPassedOn = typeof EventTypes.Heartbeat | typeof EventTypes.TableBatch;
type _NoneClaimedTwice = MustBeNever<ClaimedTwice<typeof SUBJECTS>>;
type _NoneLeftOut = MustBeNever<Exclude<EventType, NeverPassedOn | TypesIn<(typeof SUBJECTS)[number]>>>;

// A Map, so a type nobody handles finds nothing (a plain object would answer to `constructor`).
const HANDLERS = new Map<string, Handler>(SUBJECTS.flatMap((table) => Object.entries(table)));

export function handleWSMessage(ctx: WSContext, msg: WSMessage) {
	HANDLERS.get(msg.type)?.(ctx, msg);
}
