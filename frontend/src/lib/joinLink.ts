// Join links: the invite a lobby shares, and reading a code back out of one.
//
// A link /join/<code> seats whoever opens it (routes/join/[code]). It replaced
// copying "https://… Table code: ABC234", which the app's own Join box couldn't
// take back: the box allowed six characters, so a paste became "https:".

import { ApiError } from './api/client';

/** The path of a table's invite link. The entry screen keeps it in ?next=. */
export function joinPath(code: string): string {
	return `/join/${code}`;
}

/** The invite link for a table, on the site the player is using now. */
export function joinLink(origin: string, code: string): string {
	return `${origin}${joinPath(code)}`;
}

/** True for a path that is an invite link, such as a ?next= value. */
export function isJoinPath(path: string | null): boolean {
	return path !== null && /^\/join\/[^/]+$/.test(path);
}

/**
 * The join code in what a player typed or pasted into Profile's Join box: a
 * bare code (any case, stray spaces) or a whole invite link. The server
 * upper-cases too; doing it here keeps what's sent readable in the logs.
 */
export function joinCodeFrom(input: string): string {
	const link = input.match(/\/join\/([A-Za-z0-9]+)/);
	return (link ? link[1] : input).replace(/\s+/g, '').toUpperCase();
}

/**
 * What the join page says when the join is refused, and whether trying again
 * could help. Each refusal says why, in the player's terms. The server's own
 * words ("join code not found") suit Profile's box, where the player typed the
 * code and can see it; a tapped link needs more.
 */
export function joinRefusal(e: unknown): { message: string; retry: boolean } {
	if (e instanceof ApiError) {
		if (e.status === 404) {
			return { message: 'No table has this code. Check the link, or ask for a new one.', retry: false };
		}
		// JoinTable's two 409s (handler/tables.go). Seats are fixed once the
		// Prologue starts, and the server caps a table at five (maxPlayersPerGame).
		if (e.status === 409 && /started/i.test(e.message)) {
			return { message: 'This game has already started, so no one new can join.', retry: false };
		}
		if (e.status === 409 && /full/i.test(e.message)) {
			return { message: 'This table is full: it seats five players.', retry: false };
		}
		// Offline (status 0) or a server hiccup: worth another go.
		return { message: e.message, retry: e.status === 0 || e.status >= 500 };
	}
	return { message: 'Could not join the table.', retry: true };
}
