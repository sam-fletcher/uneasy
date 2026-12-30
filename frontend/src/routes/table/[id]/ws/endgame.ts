// The Shake-Up and the game's end.

import type { RecordRow } from '#lib/api/index.js';
import { startListRead } from './reads.js';
import { readPlans } from './stepReads.js';
import type { WSContext } from './context.js';

/**
 * The endgame's reads of a load: the roll, which must succeed (a failure goes to the caller), and
 * the Public Record and the plans, which are tolerated. The record's rows are frozen from here on, but
 * a Main Event load still out can land after this one, so its answer takes a ticket as the reads go
 * out, like any other, and an older load's rows cannot put a Row 13 plan back to pending.
 *
 * The plans name who each law, rumor, treaty and truth came from and on which row, and `GET /state`
 * carries none. Nothing waits for them: they land when they answer, newest read winning
 * (`readPlans`), and a failed read keeps what the page holds.
 */
export async function readEndgame(
	ctx: WSContext,
	readRoll: () => Promise<unknown>,
	readRecord: () => Promise<{ rows: RecordRow[] }>,
): Promise<void> {
	const land = startListRead(ctx, 'recordRows');
	void readPlans(ctx).then(
		(landPlans) => landPlans(),
		() => {},
	);
	const [, record] = await Promise.all([
		readRoll(),
		readRecord().catch(() => null) /* the sidebar keeps what it has */,
	]);
	land(record?.rows ?? null);
}
