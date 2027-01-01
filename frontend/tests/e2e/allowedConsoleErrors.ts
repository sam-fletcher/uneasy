/**
 * The `console.error` lines an e2e test may log without failing.
 *
 * tests/e2e/fixtures.ts fails any test whose page logs a `console.error` (and
 * any test whose page throws something nothing caught, which has no
 * allow-list: that is always a bug). Chrome writes a red "Failed to load
 * resource" line for every 4xx/5xx a page's own fetch gets, so some specs make
 * such lines with nothing wrong.
 *
 * A failure a spec causes on purpose does not belong here, whether it fakes it
 * or provokes a real refusal: the spec calls `expectFailedRequest` (fixtures.ts)
 * just before causing it, which covers only that test's own lines and fails if
 * the line never comes. This list is for what a spec cannot name or cannot
 * count (a socket that cannot connect, a read the page asks again on a timer, the
 * 401 a logged-out page gets as it loads). Each entry names the spec that makes
 * its line, and why.
 *
 * Keep it short. An entry is a place the suite agrees to stay blind, so it has
 * to be narrow: the spec's file name (always), the test within it when the line
 * comes from one test, and a pattern that names the URL or message rather than
 * every error. Past five entries, ask whether the harness
 * should change instead (the 403s a page gets once its game is deleted are not
 * here: `deleteGame` in helpers.ts tells the guard to stop listening).
 *
 * This is plain data and a matcher, with no Playwright in it, so that
 * src/lib/e2eFixtures.test.ts (part of `make check-fast`) can check the entries
 * themselves: a spec that was renamed, and a tracker item that was finished.
 */

export interface AllowedConsoleError {
	/** Matched against the line Chrome logged, with ` @ <url>` appended when it names one. */
	match: RegExp;
	/** The spec file that makes the line (`chat.spec.ts`), or the few that make the same line for the same reason.
	 *  Required: an entry with no spec would allow its line everywhere. */
	spec: string | readonly string[];
	/** Part of the title of the one test that makes the line (or of each of the few tests that do), when it is not the whole spec. */
	test?: string | readonly string[];
	/** Why the app is meant to log this, or what the bug is. One sentence. */
	reason: string;
	/** For a line that is an app bug: the `docs/work/next/<item>.md` that tracks it, without the `.md`.
	 *  A test fails once that file is gone, so the entry leaves with the fix. */
	item?: string;
}

export const ALLOWED_CONSOLE_ERRORS: readonly AllowedConsoleError[] = [
	{
		spec: 'make_war.spec.ts',
		test: [
			'a failed refresh leaves the band and sheet as they were',
			'an older page list does not wipe',
			'a failed list of wars',
			'waits on the older war’s spoils',
		],
		match: /status of 500 .* @ \S+\/api\/tables\/\d+\/wars$/,
		reason:
			'The specs fail every GET /wars for a while, and the page asks a failed one again a moment later, so how many fail depends on how long the test takes.',
	},
	{
		spec: ['connection_notice.spec.ts', 'shake_up_reconnect.spec.ts', 'views_reconnect.spec.ts'],
		match: /^WebSocket connection to 'wss:\/\/127\.0\.0\.1:\d+\/' failed: .*ERR_CONNECTION_REFUSED/,
		reason:
			'The specs point the page at a dead port to make the socket drop, and the page retries it (whether a retry falls inside the quiet window depends on timing).',
	},
	{
		spec: 'connection_notice.spec.ts',
		test: 'a reconnect whose fetch fails keeps the notice up',
		match: /^Failed to load resource: net::ERR_FAILED @ \S+\/api\/tables\/\d+\/state$/,
		reason:
			'The spec aborts every /state fetch after a reconnect to check that the notice stays up; how many go out before it stops depends on the retry timer.',
	},
	{
		spec: [
			'styleguide.spec.ts',
			'passkeys.spec.ts',
			'join_link.spec.ts',
			'home_pitch.spec.ts',
			'lost_connection.spec.ts',
			'help_marks.spec.ts',
			'loading_title.spec.ts',
		],
		match: /status of 401 .* @ \S+\/api\/accounts\/me$/,
		reason:
			'Each opens pages logged out (the style guide, the entry screen, an invite link), where a 401 is how /accounts/me says so (getMe treats it as the answer): it comes with every such page load, not from anything one test does on purpose, so no test can declare a number of them.',
	},
	{
		// The guard's own canary (tests/e2e/fixtures.spec.ts): an allow-listed line must not fail a test.
		spec: 'fixtures.spec.ts',
		test: 'a console.error the allow-list names',
		match: /^canary: an allow-listed console\.error/,
		reason: 'The canary that checks the allow-list lets a named line through.',
	},
];

const GENERIC_URL = (status: string, path: string) =>
	`Failed to load resource: the server responded with a status of ${status} @ http://localhost:1${path}`;

/**
 * What a catch-all would catch: a bare failed fetch, a script error, a 4xx or 5xx on
 * some other route. No list entry may match one (src/lib/e2eFixtures.test.ts), and
 * `expectFailedRequest` (expectedFailures.ts) refuses a declaration that would claim one.
 */
export const GENERIC_LINES: readonly string[] = [
	'',
	'some unrelated console error',
	'Failed to fetch',
	"TypeError: Cannot read properties of undefined (reading 'id')",
	'Failed to load resource: net::ERR_FAILED',
	GENERIC_URL('500 (Internal Server Error)', '/api/anything'),
	GENERIC_URL('403 (Forbidden)', '/api/tables/1/laws'),
	GENERIC_URL('404 (Not Found)', '/api/plans/1'),
	GENERIC_URL('400 (Bad Request)', '/api/plans/1'),
];

/** Which test a console.error came from: its spec file, and its own title. */
export interface Origin {
	spec: string;
	title: string;
}

/**
 * Whether `text` (a console.error line, with ` @ <url>` when Chrome gave one)
 * from this spec and test is on the list.
 */
export function isAllowedConsoleError(
	text: string,
	from: Origin,
	allowed: readonly AllowedConsoleError[] = ALLOWED_CONSOLE_ERRORS,
): boolean {
	return allowed.some(
		(a) =>
			[a.spec].flat().includes(from.spec) &&
			(a.test === undefined || [a.test].flat().some((t) => from.title.includes(t))) &&
			a.match.test(text),
	);
}
