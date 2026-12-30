import { test, expect, tableDeleted, type APIRequestContext, type Page, type Request } from './fixtures';
import { THREE_COLUMN_PX, TWO_COLUMN_PX } from '../../src/lib/breakpoints';

/**
 * Hard-deletes a game via the dev-only endpoint (handler/dev.go: DevDeleteGame).
 *
 * The test's pages are usually still open, and once their game is gone their
 * socket drops and their refetch on reconnecting gets a 403 or 404. That is the
 * teardown, so this tells the fixtures guard to stop counting console errors
 * (`tableDeleted`, tests/e2e/fixtures.ts) for the rest of the test.
 *
 * That is right at the end of a test and wrong in the middle of one. A delete
 * made while the test goes on (a helper that reseeds a game, say) passes
 * `pagesOpen: false`, after closing the pages itself, so that the rest of the
 * test keeps its console.error check.
 */
export async function deleteGame(
	request: APIRequestContext,
	gameId: number,
	{ pagesOpen = true }: { pagesOpen?: boolean } = {},
): Promise<void> {
	if (pagesOpen) tableDeleted();
	const res = await request.post('/api/dev/delete-game', { data: { game_id: gameId } });
	if (!res.ok()) {
		console.warn(`cleanup: delete-game ${gameId} failed: ${res.status()} ${await res.text()}`);
	}
}

/**
 * Registers an `afterEach` hook that deletes whichever game the test tracks,
 * so the shared e2e database doesn't accumulate games across runs. Call the
 * returned function with a game/table id right after creating or seeding it;
 * cleanup runs even if the test fails partway through.
 */
export function cleanupGameAfterEach(): (gameId: number) => void {
	let gameId: number | undefined;
	test.afterEach(async ({ request }) => {
		if (gameId === undefined) return;
		await deleteGame(request, gameId);
		gameId = undefined;
	});
	return (id: number) => {
		gameId = id;
	};
}

/** The `/api` GETs and `/_app/` loads (the page's own code) each page has started and not yet seen finish. See
 *  `tableDrawn`. */
const readsInFlight = new WeakMap<Page, Set<Request>>();

/** Starts counting this page's reads and code loads (once). It must run before the navigation, or the
 *  reads that navigation starts are not counted. */
function trackReads(page: Page): Set<Request> {
	const known = readsInFlight.get(page);
	if (known) return known;
	const open = new Set<Request>();
	readsInFlight.set(page, open);
	const isRead = (r: Request) => r.method() === 'GET' && /^\/(api|_app)\//.test(new URL(r.url()).pathname);
	page.on('request', (r) => {
		if (isRead(r)) open.add(r);
	});
	const done = (r: Request) => void open.delete(r);
	page.on('requestfinished', done);
	page.on('requestfailed', done);
	return open;
}

/**
 * Waits until the table page has drawn: it is up, and every read it has made is answered.
 * Call it (or `visitTable`) before any check that something is ABSENT: "no such section"
 * is true of a page that has drawn nothing yet, so it passes for nothing (the parting
 * spec passed that way until a quick page drew the section it denied).
 *
 * Three steps, each needed:
 *  1. A seat in the player row. It is on every table page at every width and in every
 *     phase, and is filled from the first load, never before it: the page is client-drawn,
 *     so until then the row is empty. This is the proof the page has mounted at all.
 *  2. "Loading…" gone: the first load (the game, the plans, the record, the roll, the
 *     chat) has landed. A full navigation starts with no snapshot to draw from
 *     (`#lib/sync/pageCache` holds one only for a client-side return to a table).
 *  3. No `/api` read and no `/_app/` load (the page's own code) in flight, across two
 *     frames. The phase views read more once they mount (the Prologue's tiles, a war's
 *     cost form, the Shake-Up's leverage), after "Loading…" has gone, and a plan's panel
 *     is code loaded on demand (`LazyPlanPanel`), so steps 1 and 2 alone return while
 *     they are still drawing.
 *     A read that starts on mount starts within a frame or two of the one that caused it,
 *     so each time none is in flight the page gets two frames and is looked at again: a
 *     read that chains another is waited out. Not `networkidle`, which waits 500ms of
 *     quiet on every open. The two frames cost about 30ms; what it waits on is the reads.
 *
 * What it cannot see: a read or load that starts later than two frames after the last one
 * ended (a timer, a retry), and anything drawn from the socket rather than a read. A spec that
 * checks something absent after a socket message waits for that message itself.
 *
 * It is not for a table that is meant to fail to load or to be slow (a refused, failed
 * or held read or script at opening (`play_steps` holds a plan panel's code), a seat that
 * does not exist, a paused page clock, which stops the frames): a read held on purpose
 * never finishes, so this would wait for it. Use
 * `page.goto` there, and say why beside it.
 */
export async function tableDrawn(page: Page): Promise<void> {
	const reads = trackReads(page);
	await expect(page.getByRole('navigation', { name: 'Players' }).getByRole('button').first()).toBeVisible();
	await expect(page.locator('.center-message', { hasText: 'Loading…' })).toHaveCount(0);
	await expect
		.poll(
			async () => {
				if (reads.size > 0) return false;
				await afterTwoFrames(page);
				return reads.size === 0;
			},
			{ message: 'the table has made reads that are not answered yet' },
		)
		.toBe(true);
}

/** `page.goto` to a table, then `tableDrawn`. */
export async function visitTable(page: Page, gameID: number): Promise<void> {
	trackReads(page);
	// eslint-disable-next-line no-restricted-syntax -- this is visitTable
	await page.goto(`/table/${gameID}`);
	await tableDrawn(page);
}

/** `page.reload()` on a table, then `tableDrawn`: a reload is an open like any other. */
export async function reloadTable(page: Page): Promise<void> {
	trackReads(page);
	// eslint-disable-next-line no-restricted-syntax -- this is reloadTable
	await page.reload();
	await tableDrawn(page);
}

/** The table page's three panes, by the names on their tabs. */
export type Pane = 'Public Record' | 'Play' | 'Chat';

/**
 * Brings a pane onto the screen by tapping its tab.
 *
 * Below the two-column breakpoint the table shows one pane at a time and the
 * tab bar at the foot chooses it; from there Chat is docked, so it has no tab
 * (the left column's two tabs choose between Public Record and Play); from the
 * three-column breakpoint every pane is a column and there are no tabs at all.
 * The widths come from the app's own `lib/breakpoints.ts`, so this can't drift
 * from the layout. So this taps the tab where the viewport
 * has one, and does nothing where it has not, because then the pane is already
 * on screen. That lets one spec read the same at a phone's width and a
 * desktop's. It decides from the viewport, not from what is on the page yet,
 * so it can't mistake a table that is still loading for one with no tabs.
 */
export async function openPane(page: Page, pane: Pane): Promise<void> {
	const width = page.viewportSize()?.width ?? 1280;
	const hasTab = width < TWO_COLUMN_PX || (width < THREE_COLUMN_PX && pane !== 'Chat');
	if (!hasTab) return;
	await page.getByRole('navigation', { name: 'Panes' }).getByRole('button', { name: pane }).click();
}

/** The table's title in the title bar: "Row 6 · Seek Answers", "Lobby", and so on. */
export function tableTitle(page: Page) {
	return page.getByRole('heading', { level: 1 });
}

/** What the Public Record pane shows: the chips at its foot. */
export type RecordTab = 'Events' | 'Laws' | 'Rumors';

/**
 * Opens one of the Public Record's lists: brings the pane on screen if it is a
 * tab, then taps the chip. Laws and Rumors used to be header buttons that opened
 * sheets; they are the record's own lists now.
 */
export async function openRecordTab(page: Page, tab: RecordTab): Promise<void> {
	await openPane(page, 'Public Record');
	await page.getByRole('navigation', { name: 'Public Record' }).getByRole('button', { name: tab }).click();
}

/** Opens the Tones sheet from the chat header's Tones row. */
export async function openTones(page: Page): Promise<void> {
	await openPane(page, 'Chat');
	await page.getByRole('button', { name: /^Tones/ }).click();
}

/**
 * Resolves once every finite CSS animation and transition on the page has
 * finished: a sheet sliding up, a spring-back, a fade. It waits for the
 * animation itself, not for a time long enough to cover it. Endless ones (a
 * spinner) are not waited for. A page with nothing running returns at once, so
 * it is also the way to say "whatever this triggered has played out".
 */
export async function animationsDone(page: Page): Promise<void> {
	await page.evaluate(async () => {
		const finite = document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity);
		await Promise.all(finite.map((a) => a.finished.catch(() => {}))); // cancelled: gone, which is done
	});
}

/**
 * Everything the server sends one page's sockets, as text, from the first
 * frame. Call it before the page's first navigation.
 */
export function watchFrames(page: Page): string[] {
	const frames: string[] = [];
	page.on('websocket', (ws) => ws.on('framereceived', (f) => frames.push(String(f.payload))));
	return frames;
}

/**
 * Lets a test say "the server did NOT push this to the page" without sleeping
 * for a time that should be long enough. It has `author` post a chat message
 * and waits for that message to reach the page's socket. A socket delivers in
 * order, so whatever the server pushed before the message has arrived by then.
 * Returns the frames that came before it. `author` should be a seat whose own
 * post is no news to the page: the page's own player, usually.
 */
export async function serverHasCaughtUp(
	frames: string[],
	author: APIRequestContext,
	gameID: number,
): Promise<string[]> {
	const from = frames.length;
	const marker = `caught-up-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
	const res = await author.post(`/api/tables/${gameID}/posts`, { data: { body: marker } });
	expect(res.ok(), 'the message that marks the end of what the server said').toBeTruthy();
	const arrivedAt = () => frames.findIndex((f, i) => i >= from && f.includes(marker));
	await expect.poll(arrivedAt, { message: 'the marker message reached the page' }).toBeGreaterThanOrEqual(0);
	return frames.slice(from, arrivedAt());
}

/**
 * Two painted frames: whatever the page was handed a moment ago (a response, a
 * dispatched event) has been run and drawn. For checking that something did NOT
 * change, right after the thing that would have changed it.
 */
export async function afterTwoFrames(page: Page): Promise<void> {
	await page.evaluate(
		() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
	);
}

/**
 * The open step's heading: where the game says, in words, what it asks of whom
 * (a who-line, "Your move" or "Waiting on otto", over the step alone: "The roll",
 * "Aid or interfere"). It replaced
 * the Waiting On bar. Only one is ever on screen at a time.
 */
export function stepHeading(page: Page) {
	return page.locator('.step-heading').first();
}

/**
 * The open step's heading, word for word: "Waiting on alice. Place the addendum",
 * "Your move. The roll" (read as text: the who-line, a full stop only a screen reader
 * hears, then the step; when you are one of several owed it is "Your move · also bob.
 * The roll"). The plan names its own step (plans/stepLabels), so this is
 * where a spec says which step it expects the table to be on. It replaced the
 * "alice is resolving X…" and "Dice roll in progress…" lines the panels used to print.
 */
export async function expectHeading(page: Page, text: string | RegExp): Promise<void> {
	await expect(stepHeading(page)).toHaveText(text);
}

/**
 * Who the game is waiting on, as the player row says it: a clock on each chip
 * the game waits on (bright gold on your own). The chip's accessible name carries
 * the same words ("— your move", "— their move"), so this reads the names, not
 * the paint. The old Waiting On bar listed everyone owed in words; the heading's
 * who-line names at most two of them (then "and others"), so the full set is read here.
 * Returns display names, sorted, with your own included when it is your move.
 */
export async function waitingOnNames(page: Page): Promise<string[]> {
	const labels = await page
		.getByRole('navigation', { name: 'Players' })
		.getByRole('button')
		.evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''));
	const names: string[] = [];
	for (const label of labels) {
		if (!/ — (your|their) move/.test(label)) continue;
		const m = label.match(/^View (.+?)'s retinue/);
		if (m) names.push(m[1]);
	}
	return names.sort();
}

/**
 * Waits until the game is waiting on these players, and the heading agrees:
 * "Your move" when the viewer is among them, "Waiting on …" when not. A name
 * list that includes the viewer's own name means it is their move.
 *
 * `exactly` (the default) means no one else is waited on either. Use
 * `including` where the server also names someone the test isn't about (the
 * duellist beside the player a leverage is owed to, undecided council members
 * beside the signatory).
 */
export async function expectWaitingOn(
	page: Page,
	names: string[],
	viewer: string,
	mode: 'exactly' | 'including' = 'exactly',
): Promise<void> {
	const want = [...names].sort();
	if (mode === 'exactly') {
		await expect
			.poll(() => waitingOnNames(page), { message: `the game should be waiting on exactly ${want.join(', ')}` })
			.toEqual(want);
	} else {
		await expect
			.poll(
				async () => {
					const got = await waitingOnNames(page);
					return want.every((n) => got.includes(n));
				},
				{ message: `the game should be waiting on at least ${want.join(', ')}` },
			)
			.toBe(true);
	}
	if (want.length === 0) return;
	const heading = stepHeading(page);
	const got = await waitingOnNames(page);
	if (got.includes(viewer)) {
		await expect(heading).toContainText('Your move');
	} else {
		await expect(heading).toContainText('Waiting on');
		await expect(heading).not.toContainText('Your move');
		// The who-line names the others the game waits on, never the viewer, as
		// lib/table/stepHeading.ts words it: up to two by name, then "and others".
		if (got.length > 2) {
			await expect(heading).toContainText('and others');
		} else {
			for (const n of want) await expect(heading).toContainText(n);
		}
	}
}
