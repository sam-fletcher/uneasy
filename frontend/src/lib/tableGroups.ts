// tableGroups.ts — which heading each of your tables sits under on the profile.
//
// People open this page to find where they're needed, so the list leads with
// the answer: the tables waiting on you, then every other live table, then
// the finished ones, then the archived ones. Each group keeps the order the server sent
// (most recently joined first), so a table doesn't jump about between visits
// except when its turn actually changes hands.
//
// Pure: no Svelte, no fetches, so the grouping rules are unit-testable away
// from the page's markup.

import type { MyTable } from '#lib/api/index.js';

export type TableGroupKey = 'you' | 'others' | 'finished' | 'archived';

export interface TableGroup {
	key: TableGroupKey;
	/** The small heading above the group's rows. */
	heading: string;
	tables: MyTable[];
}

/**
 * Whether play on this table has stopped: the game ended, or nobody has moved
 * or chatted in so long that the server calls it archived (owner, 2026-12-12).
 * The profile shows no turn on such a table, even though an archived game's
 * wait list still names whoever it stopped on, as the table page does.
 */
export function isOver(t: MyTable): boolean {
	return t.phase === 'ended' || t.archived;
}

/** Whether a live table is blocked on this viewer. */
export function isYourMove(t: MyTable): boolean {
	return !isOver(t) && t.waiting_on_player_ids.includes(t.player_id);
}

/**
 * The number for the app icon (appBadge.ts): the tables waiting on this viewer,
 * muted ones included. The push carries the server's count of the same set
 * (accountWaits.badge in handler/push_notifications.go).
 */
export function yourMoveCount(tables: MyTable[]): number {
	return tables.filter(isYourMove).length;
}

/**
 * The groups, in display order, with an empty group left out entirely
 * (an empty heading would only be noise).
 *
 * "Waiting on others" is where every live table that isn't waiting on you
 * goes, including one waiting on no one at all (a lobby nobody has been
 * assigned to yet, say). The alternative, a fourth heading for "waiting on
 * no one", would be a distinction with no use to a player choosing a table.
 */
export function groupTables(tables: MyTable[]): TableGroup[] {
	const groups: TableGroup[] = [
		{ key: 'you', heading: 'Waiting on you', tables: tables.filter(isYourMove) },
		{
			key: 'others',
			heading: 'Waiting on others',
			tables: tables.filter((t) => !isOver(t) && !isYourMove(t)),
		},
		{ key: 'finished', heading: 'Finished', tables: tables.filter((t) => t.phase === 'ended') },
		// A group of its own, not part of Finished (owner, 2026-12-12).
		{ key: 'archived', heading: 'Archived', tables: tables.filter((t) => t.phase !== 'ended' && t.archived) },
	];
	return groups.filter((g) => g.tables.length > 0);
}
