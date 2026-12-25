/**
 * The `console.error` lines an e2e test may log without failing.
 *
 * tests/e2e/fixtures.ts fails any test whose page logs a `console.error` (and
 * any test whose page throws something nothing caught, which has no
 * allow-list: that is always a bug). Chrome writes a red "Failed to load
 * resource" line for every 4xx/5xx a page's own fetch gets, so a few specs log
 * on purpose: they fake a server failure, cut the socket, or load a logged-out
 * page. Each such line is named here, with the spec that makes it and why.
 *
 * A spec that fakes a failure itself does not belong here: it calls
 * `expectFailedRequest` (fixtures.ts) just before causing it, which covers only
 * that test's own lines and fails if the line never comes. This list is for what
 * a spec cannot name or cannot count (a socket that cannot connect, a refusal
 * that may or may not happen).
 *
 * Keep it short. An entry is a place the suite agrees to stay blind, so it has
 * to be narrow: the spec's file name (always), the test within it when the line
 * comes from one test, and a pattern that names the URL or message rather than
 * every error. Past eleven entries, ask whether the harness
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
		spec: ['scenes.spec.ts', 'make_demands.spec.ts', 'ended_game.spec.ts'],
		test: [
			'the game ends under an open editor',
			'two players claim the same peer',
			'a pick refused on a page that missed the last one',
			'a leveraged asset cannot be picked',
			'a refused leverage does not turn the button into a final none',
		],
		match:
			/status of 409 .* @ \S+\/api\/(tables\/\d+\/scenes\/\d+\/claim-peer|plans\/\d+\/(draft-choice|demand-leverage)|assets\/\d+\/secrets|laws\/\d+)$/,
		reason:
			'Each spec lets another request (or the end of the game) land between a page and its tap, so the tap is refused with a 409, to check the page shows why (and, for Make Demands, reads again). One entry for all of them, because the list is at its cap.',
	},
	{
		spec: ['shake_up.spec.ts', 'shake_up_stale.spec.ts'],
		test: ['a tab still on round 1', 'a Pay refused because another device'],
		match: /status of 409 .* @ \S+\/api\/tables\/\d+\/shake-up\/(pick|commit)$/,
		reason:
			'Each spec leaves a tab behind the table (a round that resolved, a spend another device settled) and taps it, to check the server refuses and the screen moves on.',
	},
	{
		spec: 'prologue_slots.spec.ts',
		test: ['make, take or ANY', 'a take asks for a note', 'a sheet whose tile was claimed by someone else'],
		match: /status of 409 .* @ \S+\/api\/tables\/\d+\/prologue\/choose$/,
		reason:
			"The specs let carol claim a card under alice's open claim sheet and then tap Claim, so the server refuses it as stale, to check the sheet says so and keeps what alice typed (a make's name, a take's note); and bob claims the tile alice's sheet is open on, to check the sheet says it was taken and turns Claim off.",
	},
	{
		spec: 'chat.spec.ts',
		test: ['a failed send restores the text', 'a failed save keeps the edit field'],
		match: /status of 500 .* @ \S+\/api\/tables\/\d+\/posts$|status of 409 .* @ \S+\/api\/tables\/\d+\/posts\/\d+$/,
		reason:
			"One test fulfils POST /posts with a 500 to check that a failed send puts the text back; the other saves an edit of a message that is no longer its author's latest, so PATCH answers 409, to check the field keeps its words.",
	},
	{
		spec: 'make_war.spec.ts',
		test: [
			'a failed refresh leaves the band and sheet as they were',
			'a payment whose answer was lost',
			'refused Join shows beside her move',
			'an error shown on the payer’s own screen',
			'an older page list does not wipe',
			'a failed re-read keeps the war',
			"a read of the war that fails after the page's later war went up",
		],
		match:
			/status of 500 .* @ \S+\/api\/tables\/\d+\/wars$|status of 500 .* @ \S+\/api\/plans\/\d+\/war-state$|status of 409 .* @ \S+\/api\/plans\/\d+\/join-war$|^Failed to load resource: net::ERR_FAILED @ \S+\/api\/plans\/\d+\/pay-battle-cost$/,
		reason:
			"The specs fulfil GET /wars or /war-state with a 500 (a failed refresh leaves the war band and sheet as they were; an older list and a failed re-read leave the panel's war alone, and a read sent before the page's later war went up that fails puts no error over it), POST /join-war with a 409, and abort POST /pay-battle-cost (an error belongs to the player's own step, not the next payer's copy). Each test accepts the others' lines too: the list is at its cap.",
	},
	{
		spec: 'plan_rows.spec.ts',
		test: 'a failed eligibility load still leaves Refresh',
		match: /status of 500 .* @ \S+\/api\/tables\/\d+\/plan-eligibility$/,
		reason:
			'The spec fulfils GET /plan-eligibility with a 500 to check that Refresh stays and Try again loads the rows.',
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
		reason: 'The spec aborts the first /state fetch after a reconnect to check that the notice stays up.',
	},
	{
		spec: [
			'styleguide.spec.ts',
			'passkeys.spec.ts',
			'join_link.spec.ts',
			'home_pitch.spec.ts',
			'lost_connection.spec.ts',
			'help_marks.spec.ts',
		],
		match: /status of 401 .* @ \S+\/api\/accounts\/me$/,
		reason:
			'Each opens a page logged out (the style guide, the entry screen, an invite link), and a 401 is how /accounts/me says so (getMe treats it as the answer, not a failure).',
	},
	{
		spec: 'join_link.spec.ts',
		match: /status of (409|404) .* @ \S+\/api\/tables\/join$/,
		reason: 'Links to a started table (409) and to no table (404) check the page says why.',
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
