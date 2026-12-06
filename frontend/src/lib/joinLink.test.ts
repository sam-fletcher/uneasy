import { describe, expect, it } from 'vitest';
import { isJoinPath, joinCodeFrom, joinLink, joinPath, joinRefusal } from './joinLink';
import { safeNext } from './safeNext';
import { ApiError, OFFLINE_MESSAGE } from './api/client';

describe('joinRefusal', () => {
	// The server's words, as handler/tables.go JoinTable sends them.
	const refused = (status: number, message: string) => joinRefusal(new ApiError(message, status));

	it("says why in the player's terms, with no Try again, when the table turns the join down", () => {
		expect(refused(404, 'join code not found')).toEqual({
			message: 'No table has this code. Check the link, or ask for a new one.',
			retry: false,
		});
		expect(refused(409, 'this table has already started')).toEqual({
			message: 'This game has already started, so no one new can join.',
			retry: false,
		});
		expect(refused(409, 'table is full')).toEqual({
			message: 'This table is full: it seats five players.',
			retry: false,
		});
	});

	it('offers Try again only when the network or the server failed', () => {
		expect(refused(0, OFFLINE_MESSAGE)).toEqual({ message: OFFLINE_MESSAGE, retry: true });
		expect(refused(503, 'The server had a problem. Try again in a moment.').retry).toBe(true);
		expect(refused(400, 'join_code is required').retry).toBe(false);
		expect(joinRefusal(new Error('boom')).retry).toBe(true);
	});
});

describe('joinCodeFrom', () => {
	it('takes a bare code in any case, with stray spaces', () => {
		expect(joinCodeFrom('yyqqm3')).toBe('YYQQM3');
		expect(joinCodeFrom('  YYQ QM3 ')).toBe('YYQQM3');
	});

	it('takes the code out of a pasted invite link', () => {
		expect(joinCodeFrom('https://uneasy.up.railway.app/join/YYQQM3')).toBe('YYQQM3');
		expect(joinCodeFrom('uneasy.up.railway.app/join/yyqqm3/')).toBe('YYQQM3');
		expect(joinCodeFrom('Come play! https://uneasy.up.railway.app/join/YYQQM3')).toBe('YYQQM3');
	});

	it('round-trips the link the lobby shares', () => {
		expect(joinCodeFrom(joinLink('https://uneasy.up.railway.app', 'AB23CD'))).toBe('AB23CD');
	});
});

describe('isJoinPath', () => {
	it('is true only for an invite path', () => {
		expect(isJoinPath(joinPath('AB23CD'))).toBe(true);
		expect(isJoinPath('/join/')).toBe(false);
		expect(isJoinPath('/table/12')).toBe(false);
		expect(isJoinPath(null)).toBe(false);
	});
});

describe('safeNext', () => {
	it('keeps a path on this site', () => {
		expect(safeNext('/join/AB23CD')).toBe('/join/AB23CD');
		expect(safeNext('/table/12')).toBe('/table/12');
	});

	it('sends anything else to Profile', () => {
		expect(safeNext(null)).toBe('/profile');
		expect(safeNext('')).toBe('/profile');
		expect(safeNext('https://example.com/')).toBe('/profile');
		expect(safeNext('//example.com')).toBe('/profile');
		expect(safeNext('/\\example.com')).toBe('/profile');
		expect(safeNext('javascript:alert(1)')).toBe('/profile');
	});

	it('reads a path the way a browser does: a tab or newline after the slash is dropped, leaving "//host"', () => {
		// Each has a path after the host, so only the origin check can catch it
		// (a bare host resolves to "/", which the entry-screen rule rejects).
		expect(safeNext('/\t/example.com/join/AB23CD')).toBe('/profile');
		expect(safeNext('/\n/example.com/join/AB23CD')).toBe('/profile');
		expect(safeNext('/\r\n/example.com/table/12')).toBe('/profile');
		expect(safeNext('//example.com/table/12')).toBe('/profile');
		// An encoded slash stays part of a path on this site.
		expect(safeNext('/%2F%2Fexample.com')).toBe('/%2F%2Fexample.com');
		// The query and fragment of a real destination survive.
		expect(safeNext('/table/12?pane=chat#p5')).toBe('/table/12?pane=chat#p5');
	});

	it('never sends a player back to the entry screen', () => {
		expect(safeNext('/')).toBe('/profile');
		expect(safeNext('/?mode=signup')).toBe('/profile');
	});
});
