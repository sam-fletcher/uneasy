import { test, expect, tableDeleted, type APIRequestContext, type Page } from './fixtures';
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

/**
 * Waits until the table page has drawn from its first load, whatever the phase or the
 * viewer. Call it before any check that something is ABSENT: "no such section" is true
 * of a page that has drawn nothing yet, so it passes for nothing (the parting spec
 * passed that way until a quick page drew the section it denied).
 *
 * Two steps, both needed:
 *  1. A seat in the player row. It is on every table page at every width and in every
 *     phase (lobby, Prologue, Main Event, Shake-Up, ended) and is filled from the first
 *     load, never before it: the page is client-drawn, so until then the row is empty.
 *     This is the proof the page has mounted at all.
 *  2. "Loading…" gone. The page shows it until the whole first load has landed (the
 *     game, then the plans, the record, the roll and the chat), and a full navigation
 *     starts with no snapshot to draw from (`#lib/pageCache` holds one only for a
 *     client-side return to a table). Absent is meaningful here because step 1 showed
 *     the page is up: it would still be on screen if the load were not done.
 *
 * It is not for a table that is meant to fail to load (a refused or held fetch, a seat
 * that does not exist): use `page.goto` there.
 */
export async function tableDrawn(page: Page): Promise<void> {
	await expect(page.getByRole('navigation', { name: 'Players' }).getByRole('button').first()).toBeVisible();
	await expect(page.locator('.center-message', { hasText: 'Loading…' })).toHaveCount(0);
}

/** `page.goto` to a table, then `tableDrawn`. */
export async function visitTable(page: Page, gameID: number): Promise<void> {
	await page.goto(`/table/${gameID}`);
	await tableDrawn(page);
}

/** `page.reload()` on a table, then `tableDrawn`: a reload is an open like any other. */
export async function reloadTable(page: Page): Promise<void> {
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
		// lib/stepHeading.ts words it: up to two by name, then "and others".
		if (got.length > 2) {
			await expect(heading).toContainText('and others');
		} else {
			for (const n of want) await expect(heading).toContainText(n);
		}
	}
}
