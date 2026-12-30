import { describe, expect, it } from 'vitest';
import { ExpectedFailures, type ExpectedFailure } from '../../tests/e2e/expectedFailures';

/*
 * What `expectFailedRequest` (tests/e2e/fixtures.ts) lets through. It takes the
 * place of an allow-list entry, so what is pinned here is mostly what it refuses.
 * tests/e2e/fixtures.spec.ts shows the same against a real browser.
 */

const statusText = (status: number, reason: string) =>
	`Failed to load resource: the server responded with a status of ${status} (${reason})`;
const line = (path: string, status = 409, reason = 'Conflict') => ({
	text: statusText(status, reason),
	url: `http://localhost:8090${path}`,
	args: 0,
});
const ME: ExpectedFailure = { status: 409, path: /\/api\/accounts\/me$/ };

function declaring(...failures: ExpectedFailure[]) {
	const e = new ExpectedFailures();
	for (const f of failures) e.declare(f);
	return e;
}

describe('a declared failure', () => {
	it('covers its own line once, and is then met', () => {
		const e = declaring(ME);
		expect(e.unmet()).toHaveLength(1);
		expect(e.claim(line('/api/accounts/me'))).toBe(true);
		expect(e.unmet()).toEqual([]);
		expect(e.claim(line('/api/accounts/me')), 'a second one is not covered').toBe(false);
	});

	it('covers exactly `times` lines, and is unmet until it has seen them all', () => {
		const e = declaring({ ...ME, times: 2 });
		expect(e.claim(line('/api/accounts/me'))).toBe(true);
		expect(e.unmet()).toEqual(['status 409 on /\\/api\\/accounts\\/me$/: declared 2 time(s), seen 1']);
		expect(e.claim(line('/api/accounts/me'))).toBe(true);
		expect(e.claim(line('/api/accounts/me'))).toBe(false);
		expect(e.unmet()).toEqual([]);
	});

	it('covers nothing on another status or another path', () => {
		const e = declaring(ME);
		expect(e.claim(line('/api/accounts/me', 500, 'Internal Server Error'))).toBe(false);
		expect(e.claim(line('/api/accounts/me/tables'))).toBe(false);
		expect(e.claim(line('/api/tables/join'))).toBe(false);
		expect(e.unmet()).toHaveLength(1);
	});

	it("reads the path alone: a query is not part of it, and another route's query can't stand in", () => {
		const e = declaring({ ...ME, times: 2 });
		expect(e.claim(line('/api/accounts/me?x=1'))).toBe(true);
		expect(e.claim(line('/api/tables/join?next=/api/accounts/me'))).toBe(false);
	});

	it("never covers an app's console.error, even one with Chrome's words and the same address", () => {
		const e = declaring(ME);
		expect(e.claim({ ...line('/api/accounts/me'), args: 1 })).toBe(false);
	});

	it('covers only the Chrome line itself, not a longer or other message', () => {
		const e = declaring(ME);
		const l = line('/api/accounts/me');
		expect(e.claim({ ...l, text: `[uneasy:boundary] ${l.text}` })).toBe(false);
		expect(e.claim({ ...l, text: `${l.text}: and more` })).toBe(false);
		expect(e.claim({ ...l, text: 'Failed to load resource: net::ERR_FAILED' })).toBe(false);
		expect(e.claim({ ...l, url: '' })).toBe(false);
	});

	it('names an aborted request as such, and covers only that', () => {
		const e = declaring({ status: 'aborted', path: /\/api\/plans\/\d+\/pay-battle-cost$/ });
		const aborted = {
			text: 'Failed to load resource: net::ERR_FAILED',
			url: 'http://localhost:8090/api/plans/7/pay-battle-cost',
			args: 0,
		};
		expect(e.claim(line('/api/plans/7/pay-battle-cost', 500, 'x'))).toBe(false);
		expect(e.claim({ ...aborted, text: 'Failed to load resource: net::ERR_CONNECTION_REFUSED' })).toBe(false);
		expect(e.claim(aborted)).toBe(true);
	});

	it('is one test only: another instance knows nothing of it', () => {
		declaring(ME);
		expect(new ExpectedFailures().claim(line('/api/accounts/me'))).toBe(false);
	});
});

describe('declaring', () => {
	const refused = (path: RegExp, status: ExpectedFailure['status'] = 409) =>
		expect(() => declaring({ status, path }), String(path)).toThrow(/expectFailedRequest/);

	it('refuses a path that is not one route', () => {
		for (const path of [
			/$/,
			/\/api\/$/i,
			/\/api\/.*$/,
			/\/api\/.+$/,
			/\/api\/[a-z]+$/,
			/\/api\/\S+$/,
			/\/api\/\w+$/,
			/\/api\/tables\/.*$/,
			/\/api\/(a|n|y|t|h|i|g)+$/,
			/\/api\/tables\/join/,
			/\/api\/tables\/join\$/,
			/\/api\/tables$|accounts$/,
			/posts$/,
			/\d+$/,
			/\/api\/tables\/\d+\/posts$/g,
			/\/api\/tables\/\d+\/posts$/m,
			// A part that may be left out names two routes.
			/\/api\/tables(\/\d+)?$/,
			/\/api\/tables\/\d+(\/posts)?$/,
			/\/api\/tables\/?\d?$/,
			/\/api\/tables\/(|posts)$/,
			/\/api\/tables\/(posts|)$/,
			/\/api\/tables\/posts?$/,
			/\/api\/tables\/\d*$/,
			/\/api\/tables\/\d{0,}$/,
			/\/api\/(?:tables)$/,
			/\/api\/tables\/(\d+)$/,
			// A chunk is declared by its whole name, never as any chunk.
			/\/_app\/immutable\/chunks\/.+\.js$/,
			/\/_app\/immutable\/chunks\/[\w-]+\.js$/,
			/\/_app\/immutable\/chunks\/abc.js$/,
			/\/_app\/immutable\/$/,
		])
			refused(path);
	});

	it('refuses one that would claim a line the allow-list may not name either', () => {
		refused(/\/api\/tables\/\d+\/laws$/, 403);
		refused(/\/api\/plans\/\d+$/, 404);
		refused(/\/api\/anything$/, 500);
	});

	it('takes a named route, an id and a choice, and leaves what a status could not mean', () => {
		expect(() =>
			declaring(
				ME,
				{ status: 500, path: /^\/api\/tables$/ },
				{ status: 404, path: /\/api\/tables\/join$/ },
				{ status: 500, path: /\/api\/tables\/\d+\/reminder-mute$/ },
				{ status: 409, path: /\/api\/tables\/\d+\/shake-up\/(pick|commit)$/ },
				{ status: 409, path: /\/api\/tables\/\d+\/laws$/ },
				{ status: 500, path: /\/api\/plans\/\d+\/war-state$/ },
				{ status: 'aborted', path: /^\/_app\/immutable\/chunks\/D-HW_9b\.js$/ },
			),
		).not.toThrow();
	});

	it('refuses a status that is not a failure, and a count below one', () => {
		for (const status of [200, 302, 600, 409.5])
			expect(() => declaring({ status, path: ME.path })).toThrow(/expectFailedRequest/);
		for (const times of [0, -1, 1.5]) expect(() => declaring({ ...ME, times })).toThrow(/expectFailedRequest/);
	});
});
