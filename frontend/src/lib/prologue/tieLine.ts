// tieLine.ts — the one line under a board when players are level on a track (owner, 2026-12-10;
// DECISIONS, "Points replace ANY: the screens"): who is level, on which track, at what number, and
// why one ranks above the other. Only drawn when there is a tie. The number is the one the board
// shows (the points on the display base of 100).

import { boardNumber, type TieGroup } from './points.js';

/** One piece of the line: plain words, or a player's name (drawn in their colour on screen). */
export type TieSegment = string | { player: number };

/** The line as pieces, so a screen can draw each name in its player's colour (a name in running text
 *  is coloured, owner's screen anatomy). The wording is `tieLine`'s, piece for piece. */
export function tieSegments(group: TieGroup, trackName: string): TieSegment[] {
	const ps = group.players;
	const who = (id: number): TieSegment => ({ player: id });
	const list: TieSegment[] =
		ps.length === 2
			? [who(ps[0]), ' and ', who(ps[1])]
			: [
					...ps.slice(0, -1).flatMap((id, i): TieSegment[] => (i === 0 ? [who(id)] : [', ', who(id)])),
					' and ',
					who(ps[ps.length - 1]),
				];
	const why: TieSegment[] =
		ps.length === 2
			? [who(ps[0]), ' finished claiming first, so ranks higher.']
			: ['they rank in the order they finished claiming.'];
	return [...list, ` are level on ${trackName} at ${boardNumber(group.points)}: `, ...why];
}

/** "bob and dave are level on Knowledge at 176: bob finished claiming first, so ranks higher."
 *  A group is in ranking order, so the first name finished claiming first. Three or more read as the
 *  order they finished in. */
export function tieLine(group: TieGroup, nameOf: (id: number) => string, trackName: string): string {
	return tieSegments(group, trackName)
		.map((seg) => (typeof seg === 'string' ? seg : nameOf(seg.player)))
		.join('');
}
