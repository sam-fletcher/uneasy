// tieLine.ts — the one line under a board when players are level on a track (owner, 2026-12-10;
// DECISIONS, "Points replace ANY: the screens"): who is level, on which track, at what number, and
// why one ranks above the other. Only drawn when there is a tie. The number is the one the board
// shows (the points on the display base of 100).

import { boardNumber, type TieGroup } from './points.js';

/** "bob and dave are level on Knowledge at 176: bob finished claiming first, so ranks higher."
 *  A group is in ranking order, so the first name finished claiming first. Three or more read as the
 *  order they finished in. */
export function tieLine(group: TieGroup, nameOf: (id: number) => string, trackName: string): string {
	const names = group.players.map(nameOf);
	const list =
		names.length === 2
			? `${names[0]} and ${names[1]}`
			: `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
	const why =
		names.length === 2
			? `${names[0]} finished claiming first, so ranks higher.`
			: 'they rank in the order they finished claiming.';
	return `${list} are level on ${trackName} at ${boardNumber(group.points)}: ${why}`;
}
