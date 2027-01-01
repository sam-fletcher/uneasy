import { test, expect, expectFailedRequest, request as pwRequest, type APIRequestContext } from './fixtures';
import { afterTwoFrames, cleanupGameAfterEach, openPane, visitTable, reloadTable } from './helpers';
import { E2E } from './baseUrl';
import { playTurnScene } from './helpers/turn_scene';

// What this spec is about comes after a roll, so the roll's sheet is closed as it gets in the way.
test.use({ passRollSheets: true });

// End-to-end coverage for the multi-player chat path: two browser contexts
// (alice, bob), each with its own cookie jar; alice creates a table, bob
// joins, alice posts a chat message, and we assert bob's page picks it up
// via the WebSocket hub without a reload.
//
// Table creation and join are done via the HTTP API rather than the UI —
// the UI for those flows is exercised separately. This spec exists to pin
// the chat + WebSocket loop specifically. The Chat Overhaul Phase 2 tests
// below (catch-up, scroll-up pagination, no-yank, jump-to-history) extend
// it, and the Phase 3 test (hide-edits switch) extends it further —
// see adr/CHAT_OVERHAUL_PLAN.md.

async function devLogin(api: APIRequestContext, username: string) {
	const res = await api.post(`/api/dev/login?username=${encodeURIComponent(username)}`);
	expect(res.ok(), `dev-login for ${username} failed`).toBeTruthy();
}

/** Posts `count` player messages via the API, sequentially, with bodies
 *  `${prefix}-0` .. `${prefix}-(count-1)`. Used to build up enough chat
 *  history that the windowed feed's pagination/context math kicks in. */
async function sendMessages(api: APIRequestContext, tableId: number, prefix: string, count: number) {
	for (let i = 0; i < count; i++) {
		const res = await api.post(`/api/tables/${tableId}/posts`, { data: { body: `${prefix}-${i}` } });
		expect(res.ok(), `post ${prefix}-${i} failed`).toBeTruthy();
	}
}

/** The newest post's id, as seen by `api`. */
async function newestPostID(api: APIRequestContext, tableId: number): Promise<number> {
	const res = await api.get(`/api/tables/${tableId}/posts`);
	expect(res.ok()).toBeTruthy();
	const { posts } = (await res.json()) as { posts: { id: number }[] };
	return posts[posts.length - 1].id;
}

/** The server's copy of a message sent from the box, once it has it. A sent line is drawn from the tap,
 *  so seeing it on the sender's page doesn't say the server has it yet. */
async function savedPost(api: APIRequestContext, tableId: number, words: string) {
	type Saved = {
		body: string;
		voice: string | null;
		speaking_as_asset_id: number | null;
		mentioned_player_ids: number[];
	};
	let found: Saved | undefined;
	await expect
		.poll(async () => {
			const res = await api.get(`/api/tables/${tableId}/posts`);
			const { posts } = (await res.json()) as { posts: Saved[] };
			found = posts.find((p) => p.body.includes(words));
			return found;
		}, `the server has not saved "${words}"`)
		.toBeTruthy();
	return found!;
}

const track = cleanupGameAfterEach();

// The page waits this long after the reader reaches the bottom before it tells the
// server what was read (ChatPanel's readReportTimer). The specs that prove a report is
// NOT made run on Playwright's fake clock and move it past the wait, rather than sleep.
const READ_REPORT_MS = 2000;

/** How many read-marker reports the page has made. Count from before it loads. */
function countReadReports(page: import('@playwright/test').Page) {
	let made = 0;
	page.on('request', (r) => {
		if (r.method() === 'PUT' && r.url().endsWith('/read-marker')) made += 1;
	});
	return () => made;
}

/** Moves the page's clock past the read-report wait (and then some), so a report the
 *  page meant to make has been made, and it has gone out by the time this returns. */
async function letReadReportsFire(page: import('@playwright/test').Page, ms = READ_REPORT_MS + 1000) {
	await page.clock.runFor(ms);
	await afterTwoFrames(page);
}

test('alice sends a chat message; bob sees it live', async ({ browser }) => {
	const aliceCtx = await browser.newContext({ baseURL: E2E });
	const bobCtx = await browser.newContext({ baseURL: E2E });

	await devLogin(aliceCtx.request, 'alice');
	await devLogin(bobCtx.request, 'bob');

	// Alice creates the table via API; capture the id and join code.
	const createRes = await aliceCtx.request.post('/api/tables');
	expect(createRes.ok()).toBeTruthy();
	const { game } = await createRes.json();
	const tableId: number = game.id;
	track(tableId);
	const joinCode: string = game.join_code;

	// Bob joins by code.
	const joinRes = await bobCtx.request.post('/api/tables/join', {
		data: { join_code: joinCode },
	});
	expect(joinRes.ok(), `bob could not join ${joinCode}`).toBeTruthy();

	// Both open the table page. Pages are created from the per-user contexts
	// so each carries the right session cookie.
	const alicePage = await aliceCtx.newPage();
	const bobPage = await bobCtx.newPage();
	await Promise.all([visitTable(alicePage, tableId), visitTable(bobPage, tableId)]);

	// The chat panel is rendered with aria-label="Chat" on desktop. Wait for
	// bob's panel to mount and his WebSocket subscription to be live before
	// alice sends.
	const bobChat = bobPage.getByRole('complementary', { name: 'Chat' });
	await expect(bobChat).toBeVisible();
	const aliceChat = alicePage.getByRole('complementary', { name: 'Chat' });
	await expect(aliceChat).toBeVisible();

	const message = `hello-from-alice-${Date.now()}`;
	await aliceChat.getByPlaceholder('Write a message…').fill(message);
	await aliceChat.getByRole('button', { name: 'Send' }).click();

	// Alice should see her own message echo back.
	await expect(aliceChat.getByText(message)).toBeVisible();

	// The real assertion: bob's page picks it up via the WebSocket broadcast
	// without any navigation or reload.
	await expect(bobChat.getByText(message)).toBeVisible();

	await aliceCtx.close();
	await bobCtx.close();
});

test('catch-up: messages sent while away light the Chat tab and show the "N new" divider', async ({ browser }) => {
	const aliceCtx = await browser.newContext({ baseURL: E2E });
	const bobCtx = await browser.newContext({ baseURL: E2E });
	await devLogin(aliceCtx.request, 'alice');
	await devLogin(bobCtx.request, 'bob');

	const createRes = await aliceCtx.request.post('/api/tables');
	const { game } = await createRes.json();
	const tableId: number = game.id;
	track(tableId);
	await bobCtx.request.post('/api/tables/join', { data: { join_code: game.join_code } });

	// Bob posts while alice is "away" — she hasn't opened the table page yet,
	// so her last_read_post_id is still 0 and every one of these is unread.
	const awayMessage = `away-msg-${Date.now()}`;
	await bobCtx.request.post(`/api/tables/${tableId}/posts`, { data: { body: awayMessage } });

	// Mobile viewport: below 744px the chat is a tab, and the tab is where the
	// blue "new" dot shows. From two columns up the chat is docked and always on
	// screen, so there is no closed state to put a dot on. See feedback_mobile_first.
	const alicePage = await aliceCtx.newPage();
	await alicePage.setViewportSize({ width: 390, height: 844 });
	await visitTable(alicePage, tableId);

	const chatTab = alicePage.getByRole('navigation', { name: 'Panes' }).getByRole('button', { name: 'Chat' });
	await expect(chatTab.getByRole('img', { name: 'new messages' })).toBeVisible();
	// A dot, never a count.
	await expect(chatTab).not.toContainText(/\d/);

	// Opening the pane reveals the unread divider above the first unseen line: bob's
	// join (a lobby.joined log line, unread for alice), then the message that arrived
	// while she was away. The count lives in the divider ("2 new"), not on the tab.
	await chatTab.click();
	const chat = alicePage.locator('[aria-label="Chat"]');
	await expect(chat.getByRole('separator', { name: '2 new messages' })).toBeVisible();
	await expect(chat.getByText('2 new', { exact: true })).toBeVisible();
	await expect(chat.getByText(awayMessage)).toBeVisible();

	// Having had the new messages on screen, the dot clears.
	await expect(chatTab.getByRole('img', { name: 'new messages' })).toHaveCount(0, { timeout: 10_000 });

	await aliceCtx.close();
	await bobCtx.close();
});

test('scroll-up pagination: older posts outside the initial window load on demand', async ({ browser }) => {
	const aliceCtx = await browser.newContext({ baseURL: E2E });
	const bobCtx = await browser.newContext({ baseURL: E2E });
	await devLogin(aliceCtx.request, 'alice');
	await devLogin(bobCtx.request, 'bob');

	const createRes = await aliceCtx.request.post('/api/tables');
	const { game } = await createRes.json();
	const tableId: number = game.id;
	track(tableId);
	await bobCtx.request.post('/api/tables/join', { data: { join_code: game.join_code } });

	// Build up history in two batches with alice's read marker parked between
	// them, so a *fresh* load's "extend back 30 posts of read context" doesn't
	// simply swallow the whole thing (a brand-new marker of 0 would pull in
	// every unread post regardless of count, up to the 500 cap — see
	// buildInitialWindow in handler/posts.go). filler-* ends up outside the
	// initial window; newmsg-* stays inside it.
	await sendMessages(bobCtx.request, tableId, 'filler', 50);
	const markerID = await newestPostID(aliceCtx.request, tableId);
	const markRes = await aliceCtx.request.put(`/api/tables/${tableId}/read-marker`, {
		data: { last_read_post_id: markerID },
	});
	expect(markRes.ok()).toBeTruthy();
	await sendMessages(bobCtx.request, tableId, 'newmsg', 120);

	const alicePage = await aliceCtx.newPage();
	await visitTable(alicePage, tableId);
	const aliceChat = alicePage.getByRole('complementary', { name: 'Chat' });
	await expect(aliceChat).toBeVisible();
	const feed = aliceChat.locator('.feed');

	await expect(feed.getByText('newmsg-0')).toBeVisible();
	await expect(feed.getByText('filler-0')).toHaveCount(0);

	await feed.evaluate((el) => {
		el.scrollTop = 0;
		el.dispatchEvent(new Event('scroll'));
	});

	await expect(feed.getByText('filler-0')).toBeVisible();

	await aliceCtx.close();
	await bobCtx.close();
});

test('scrolled away from the bottom is not yanked back when a new message arrives', async ({ browser }) => {
	const aliceCtx = await browser.newContext({ baseURL: E2E });
	const bobCtx = await browser.newContext({ baseURL: E2E });
	await devLogin(aliceCtx.request, 'alice');
	await devLogin(bobCtx.request, 'bob');

	const createRes = await aliceCtx.request.post('/api/tables');
	const { game } = await createRes.json();
	const tableId: number = game.id;
	track(tableId);
	await bobCtx.request.post('/api/tables/join', { data: { join_code: game.join_code } });

	// Enough history that the feed genuinely overflows and has something to
	// scroll away from.
	await sendMessages(bobCtx.request, tableId, 'seed', 40);

	const alicePage = await aliceCtx.newPage();
	await visitTable(alicePage, tableId);
	const aliceChat = alicePage.getByRole('complementary', { name: 'Chat' });
	await expect(aliceChat).toBeVisible();
	const feed = aliceChat.locator('.feed');
	await expect(feed.getByText('seed-39')).toBeVisible();

	await feed.evaluate((el) => {
		el.scrollTop = 0;
		el.dispatchEvent(new Event('scroll'));
	});
	const scrollTopBefore = await feed.evaluate((el) => el.scrollTop);

	const message = `no-yank-${Date.now()}`;
	await bobCtx.request.post(`/api/tables/${tableId}/posts`, { data: { body: message } });

	// The pill appears instead of the view snapping to the tail.
	await expect(aliceChat.locator('.new-pill')).toBeVisible();
	const scrollTopAfter = await feed.evaluate((el) => el.scrollTop);
	expect(scrollTopAfter).toBeLessThanOrEqual(scrollTopBefore + 5);

	// Tapping the pill catches her up.
	await aliceChat.locator('.new-pill').click();
	await expect(feed.getByText(message)).toBeVisible();
	await expect(aliceChat.locator('.new-pill')).toHaveCount(0);

	await aliceCtx.close();
	await bobCtx.close();
});

test('hide edits switch: hides a Trace rename post, keeps a Default take post visible', async ({ browser }) => {
	// A fresh lobby-phase table has no public-record row yet, and
	// EmitSystemPost silently drops any post whose rowNumber doesn't match an
	// existing row (see handler/posts.go) — so asset.renamed/asset.taken would
	// never actually land. Seed straight to main_event, like the jump-to-row
	// test below, so the row FK is satisfied.
	const reset = await pwRequest.newContext({ baseURL: E2E });
	const seedRes = await reset.post('/api/dev/seed', {
		data: { phase: 'main_event', players: ['alice', 'bob'] },
	});
	const { game_id: tableId, players } = await seedRes.json();
	const bobPlayerID: number = players[1].id;
	track(tableId);
	await reset.dispose();

	const aliceCtx = await browser.newContext({ baseURL: E2E });
	const bobCtx = await browser.newContext({ baseURL: E2E });
	await devLogin(aliceCtx.request, 'alice');
	await devLogin(bobCtx.request, 'bob');

	// Alice creates a peer, then renames it — asset.renamed is Trace-tier (an
	// edit), hidden by default.
	const createAssetRes = await aliceCtx.request.post(`/api/dev/tables/${tableId}/assets`, {
		data: { asset_type: 'peer', name: 'Original Name', is_main_character: false, marginalia: ['a trusted contact'] },
	});
	expect(createAssetRes.ok(), `create asset failed: ${await createAssetRes.text()}`).toBeTruthy();
	const assetId: number = (await createAssetRes.json()).asset.id;

	const renameRes = await aliceCtx.request.put(`/api/assets/${assetId}`, {
		data: { name: 'Renamed Peer' },
	});
	expect(renameRes.ok(), `rename failed: ${await renameRes.text()}`).toBeTruthy();

	// Bob takes it (dev shortcut — players have no raw take route) — asset.taken
	// is Default-tier and always visible.
	const takeRes = await bobCtx.request.post('/api/dev/take-asset', {
		data: { asset_id: assetId, player_id: bobPlayerID },
	});
	expect(takeRes.ok(), `take failed: ${await takeRes.text()}`).toBeTruthy();

	const alicePage = await aliceCtx.newPage();
	await visitTable(alicePage, tableId);
	const aliceChat = alicePage.getByRole('complementary', { name: 'Chat' });
	await expect(aliceChat).toBeVisible();
	const feed = aliceChat.locator('.feed');

	// Default state: edits hidden — the rename post is gone, the take
	// post shows regardless. Display names default to the (lowercase)
	// dev-login username — see handler/tables.go's DisplayName: acct.Username.
	await expect(feed.getByText('bob took Renamed Peer', { exact: false })).toBeVisible();
	await expect(feed.getByText('renamed Original Name', { exact: false })).toHaveCount(0);

	// Unchecking "Hide edits" reveals the rename post too.
	await aliceChat.getByRole('switch', { name: 'Hide edits' }).uncheck();
	await expect(feed.getByText('renamed Original Name', { exact: false })).toBeVisible();

	await aliceCtx.close();
	await bobCtx.close();
});

// A taken asset's mark is blue, a leveraged one orange, a destroyed one red, and a torn note's sheet
// red (owner, 2026-12-31). They keep those colours on an important line (another player's break),
// where most marks are gold: the coordinator's proposal, which the owner read and didn't object to.
// The unit tests see the slot's tone; only a page sees the painted colour. A destroyed
// asset's line must still find the asset's type, as it arrives and after a reload.
test('a take, leverage, break and torn note colour their marks, on gold lines too', async ({ browser }) => {
	const reset = await pwRequest.newContext({ baseURL: E2E });
	const seedRes = await reset.post('/api/dev/seed', {
		data: { phase: 'main_event', players: ['alice', 'bob'] },
	});
	const { game_id: tableId, players } = await seedRes.json();
	const [alice, bob]: number[] = players.map((p: { id: number }) => p.id);
	track(tableId);
	await reset.dispose();

	const ctx = await browser.newContext({ baseURL: E2E, viewport: { width: 375, height: 812 } });
	await devLogin(ctx.request, 'alice');
	const page = await ctx.newPage();
	await visitTable(page, tableId);
	await openPane(page, 'Chat');
	const feed = page.getByRole('complementary', { name: 'Chat' }).locator('.feed');

	const post = async (path: string, data: object) => {
		const res = await ctx.request.post(path, { data });
		expect(res.ok(), `${path} failed: ${await res.text()}`).toBeTruthy();
		return res.json();
	};
	// Each has one note, on position 1 to 4, so one tear destroys it.
	const make = async (name: string) => {
		const { asset } = await post(`/api/dev/tables/${tableId}/assets`, {
			asset_type: 'holding',
			name,
			marginalia: ['a note'],
		});
		return { asset_id: asset.id as number, position: asset.marginalia[0].position as number };
	};
	const mill = await make('The Mill');
	const key = await make('The Key');
	const grain = await make('Grain');
	const ott = await make('Ott');
	await post('/api/dev/take-asset', { asset_id: mill.asset_id, player_id: bob });
	await post(`/api/dev/assets/${key.asset_id}/leverage`, {});
	await post('/api/dev/tear-marginalia', { ...grain, player_id: alice });
	await post('/api/dev/tear-marginalia', { ...ott, player_id: bob });

	const painted = (token: string) =>
		page.evaluate((name) => {
			const probe = document.body.appendChild(document.createElement('span'));
			probe.style.color = `var(${name})`;
			const colour = getComputedStyle(probe).color;
			probe.remove();
			return colour;
		}, token);
	const check = async () => {
		const blue = await painted('--color-highlight');
		const red = await painted('--color-danger');
		const orange = await painted('--color-leveraged');
		// The drawing's own colour, which is what its strokes take.
		const drawing = (code: string) => feed.locator(`.log[data-code="${code}"] .log-mark svg`);
		const holding = (code: string) => feed.locator(`.log[data-code="${code}"] .log-mark [aria-label="Holding"]`);
		await expect(holding('asset.taken')).toHaveCount(1);
		await expect(holding('asset.leveraged')).toHaveCount(1);
		await expect(holding('asset.destroyed')).toHaveCount(2);
		await expect(drawing('asset.taken')).toHaveCSS('color', blue);
		await expect(drawing('asset.leveraged')).toHaveCSS('color', orange);
		for (const code of ['asset.destroyed', 'marginalia.torn']) {
			const ordinary = feed.locator(`.log:not(.important)[data-code="${code}"]`);
			const important = feed.locator(`.log.important[data-code="${code}"]`);
			await expect(ordinary.locator('.log-mark svg')).toHaveCSS('color', red);
			await expect(important.locator('.log-mark svg')).toHaveCSS('color', red);
		}
	};
	await check();
	await reloadTable(page);
	await openPane(page, 'Chat');
	await check();

	await ctx.close();
});

// Chat Overhaul Phase 4: scene containers. A turn scene's whole span —
// in-character lines and table-talk alike (single chronology) — renders
// inside one collapsible container, distinct from plain messages sent
// outside any scene. Mobile-first, per feedback_mobile_first: verify the
// narrow-viewport collapsed-strip path before the desktop column.
test('scene container: single chronology, collapses once ended and read, expands on tap', async ({ browser }) => {
	const reset = await pwRequest.newContext({ baseURL: E2E });
	const seedRes = await reset.post('/api/dev/seed', {
		data: { phase: 'main_event', players: ['alice', 'bob'] },
	});
	const { game_id: tableId, players } = await seedRes.json();
	track(tableId);
	const alicePlayerID: number = players[0].id;
	await reset.dispose();

	const aliceCtx = await browser.newContext({ baseURL: E2E });
	const bobCtx = await browser.newContext({ baseURL: E2E });
	await devLogin(aliceCtx.request, 'alice'); // alice is the seed's facilitator + focus player
	await devLogin(bobCtx.request, 'bob');

	// Alice (focus player) opens a scene.
	const sceneRes = await aliceCtx.request.post(`/api/tables/${tableId}/scenes`, {
		data: {
			situation: 'A quiet moment before the storm.',
			location_custom: 'The Mill',
			time_elapsed: 'days',
			present_peer_ids: [],
		},
	});
	expect(sceneRes.ok(), `create scene failed: ${await sceneRes.text()}`).toBeTruthy();

	// Alice's main character (seeded by SeedMainEvent) to post in character;
	// the focus player's MC is implicitly present, no claim needed.
	const assetsRes = await aliceCtx.request.get(`/api/tables/${tableId}/assets`);
	const { assets } = (await assetsRes.json()) as {
		assets: { id: number; owner_id: number; is_main_character: boolean }[];
	};
	const aliceMC = assets.find((a) => a.owner_id === alicePlayerID && a.is_main_character);
	expect(aliceMC, 'alice main character not found').toBeTruthy();

	// One in-character line and one table-talk line — single chronology, both
	// inside the scene container.
	const icBody = 'The wind picks up.';
	const ttBody = 'nice weather huh';
	await aliceCtx.request.post(`/api/tables/${tableId}/posts`, {
		data: { body: icBody, speaking_as_asset_id: aliceMC!.id },
	});
	await bobCtx.request.post(`/api/tables/${tableId}/posts`, { data: { body: ttBody } });

	const alicePage = await aliceCtx.newPage();
	await alicePage.setViewportSize({ width: 390, height: 844 }); // mobile-first
	await visitTable(alicePage, tableId);
	await openPane(alicePage, 'Chat');
	const chat = alicePage.locator('[aria-label="Chat"]');
	await expect(chat).toBeVisible();

	// Live scene: expanded, header shows the banner and says it is live, and
	// can't collapse. (No message count: totals belong in lists, not in chrome.)
	const header = chat.locator('.scene-header');
	await expect(header).toBeVisible();
	await expect(header).toContainText('The Mill');
	await expect(header).toContainText('Live');
	await expect(header).not.toContainText('messages');
	// The title card: the time over the place, then the situation as the scene's first words
	// (drawn once, from the scene.started post), then who is with them.
	await expect(header.locator('.span-eyebrow')).toHaveText('Days later');
	await expect(chat.locator('.scene-opening')).toHaveText('A quiet moment before the storm.');
	await expect(chat.getByText('A quiet moment before the storm.')).toHaveCount(1);
	await expect(chat.locator('.scene-participants')).toContainText('With');
	await expect(header).toBeDisabled();
	const box = await header.boundingBox();
	expect(box?.height ?? 0).toBeGreaterThanOrEqual(44); // mobile-first tap target

	await expect(chat.getByText(icBody)).toBeVisible();
	await expect(chat.getByText(ttBody)).toBeVisible();
	// Registers: in-character gets the heavier treatment, table-talk the
	// lighter one — both only apply inside the scene container.
	await expect(chat.locator('.message.in-character', { hasText: icBody })).toBeVisible();
	await expect(chat.locator('.message.table-talk', { hasText: ttBody })).toBeVisible();

	// Alice ends the scene, then marks everything read so the next load's
	// default-collapse isn't overridden by an unread divider landing inside it.
	const recordLine = 'The wind drops, and Ott goes home.';
	const endRes = await aliceCtx.request.post(`/api/tables/${tableId}/end-scene`, { data: { record_line: recordLine } });
	expect(endRes.ok(), `end-scene failed: ${await endRes.text()}`).toBeTruthy();
	const markerID = await newestPostID(aliceCtx.request, tableId);
	const markRes = await aliceCtx.request.put(`/api/tables/${tableId}/read-marker`, {
		data: { last_read_post_id: markerID },
	});
	expect(markRes.ok()).toBeTruthy();

	// A plain message sent after the scene ends lives outside any container
	// and never gets the in-scene register classes.
	const afterBody = 'the scene is over now';
	await bobCtx.request.post(`/api/tables/${tableId}/posts`, { data: { body: afterBody } });

	await reloadTable(alicePage);
	await openPane(alicePage, 'Chat');
	const chat2 = alicePage.locator('[aria-label="Chat"]');
	const header2 = chat2.locator('.scene-header');
	await expect(header2).toBeVisible();
	await expect(header2).toContainText('The Mill');
	await expect(header2).not.toBeDisabled();

	// Collapsed by default (ended + fully read): inner posts aren't rendered, and the scene is
	// folded to the line it was ended with.
	await expect(chat2.locator('.scene-summary')).toContainText(recordLine);
	await expect(chat2.locator('.scene-summary .scene-count')).toHaveText(/·\s+\d+\s+messages?/);
	await expect(chat2.locator('.scene-opening')).toHaveCount(0);
	await expect(chat2.getByText(icBody)).toHaveCount(0);
	await expect(chat2.getByText(ttBody)).toHaveCount(0);
	await expect(chat2.getByText(afterBody)).toBeVisible();
	const afterMessage = chat2.locator('.message', { hasText: afterBody });
	await expect(afterMessage).not.toHaveClass(/in-character/);
	await expect(afterMessage).not.toHaveClass(/table-talk/);

	// Tap to expand reveals the single chronology again.
	await header2.click();
	await expect(chat2.getByText(icBody)).toBeVisible();
	await expect(chat2.getByText(ttBody)).toBeVisible();

	await aliceCtx.close();
	await bobCtx.close();
});

test('scene container renders in the always-open desktop chat column', async ({ browser }) => {
	const reset = await pwRequest.newContext({ baseURL: E2E });
	const seedRes = await reset.post('/api/dev/seed', {
		data: { phase: 'main_event', players: ['alice', 'bob'] },
	});
	const { game_id: tableId } = await seedRes.json();
	track(tableId);
	await reset.dispose();

	const aliceCtx = await browser.newContext({ baseURL: E2E });
	await devLogin(aliceCtx.request, 'alice');

	const sceneRes = await aliceCtx.request.post(`/api/tables/${tableId}/scenes`, {
		data: {
			situation: 'A quiet moment before the storm.',
			location_custom: 'The Docks',
			time_elapsed: 'moments',
			present_peer_ids: [],
		},
	});
	expect(sceneRes.ok(), `create scene failed: ${await sceneRes.text()}`).toBeTruthy();
	await aliceCtx.request.post(`/api/tables/${tableId}/posts`, { data: { body: 'quiet down at the docks' } });

	// Default Playwright viewport (1280x720) is three columns; the chat is
	// docked on the right, with no tab to tap.
	const alicePage = await aliceCtx.newPage();
	await visitTable(alicePage, tableId);
	const aliceChat = alicePage.getByRole('complementary', { name: 'Chat' });
	await expect(aliceChat).toBeVisible();

	const header = aliceChat.locator('.scene-header');
	await expect(header).toBeVisible();
	await expect(header).toContainText('The Docks');
	await expect(header).toBeDisabled(); // still live

	await aliceCtx.request.post(`/api/tables/${tableId}/end-scene`, { data: { record_line: 'The scene closes.' } });
	const markerID = await newestPostID(aliceCtx.request, tableId);
	await aliceCtx.request.put(`/api/tables/${tableId}/read-marker`, { data: { last_read_post_id: markerID } });

	await reloadTable(alicePage);
	const header2 = aliceChat.locator('.scene-header');
	await expect(header2).not.toBeDisabled();
	await expect(aliceChat.getByText('quiet down at the docks')).toHaveCount(0);
	await header2.click();
	await expect(aliceChat.getByText('quiet down at the docks')).toBeVisible();

	await aliceCtx.close();
});

// Chat Overhaul Phase 5: plan-scenes. Host Festivity has no location/time
// setup step — the plan-scene opens automatically the moment resolution
// kicks off, with every player already a participant (no join step; see
// hfRoster in handler/plan_host_festivity.go) — so both host and guest can
// speak in character immediately, rendering inside the SAME scene-container
// UI Phase 4 already built (no ChatPanel/chatFeed changes needed for this).
test("plan-scene: a festivity renders both players' in-character posts inside one container", async ({ browser }) => {
	const reset = await pwRequest.newContext({ baseURL: E2E });
	const seedRes = await reset.post('/api/dev/seed', {
		data: { phase: 'main_event', players: ['alice', 'bob'] },
	});
	const { game_id: tableId, players } = await seedRes.json();
	track(tableId);
	const alicePlayerID: number = players[0].id;
	const bobPlayerID: number = players[1].id;
	await reset.dispose();

	const aliceCtx = await browser.newContext({ baseURL: E2E });
	const bobCtx = await browser.newContext({ baseURL: E2E });
	await devLogin(aliceCtx.request, 'alice'); // alice is the seed's facilitator + focus player
	await devLogin(bobCtx.request, 'bob');

	// Alice hosts a festivity.
	await playTurnScene(aliceCtx.request, tableId);
	const prepRes = await aliceCtx.request.post(`/api/tables/${tableId}/prepare-plan`, {
		data: { plan_type: 'host_festivity', preparation_notes: 'a grand ball' },
	});
	expect(prepRes.ok(), `prepare-plan failed: ${await prepRes.text()}`).toBeTruthy();
	const { plan } = await prepRes.json();

	// Jump straight to the festivity's row — advance-row's row-state broadcast
	// auto-kicks off resolution for a pending plan on the new current row (no
	// separate "click resolve" step; see broadcastRowState in handler/row_state.go).
	const jumpRes = await aliceCtx.request.post('/api/dev/advance-row', { data: { plan_id: plan.id } });
	expect(jumpRes.ok(), `advance-row failed: ${await jumpRes.text()}`).toBeTruthy();

	const assetsRes = await aliceCtx.request.get(`/api/tables/${tableId}/assets`);
	const { assets } = (await assetsRes.json()) as {
		assets: { id: number; owner_id: number; is_main_character: boolean }[];
	};
	const aliceMC = assets.find((a) => a.owner_id === alicePlayerID && a.is_main_character);
	const bobMC = assets.find((a) => a.owner_id === bobPlayerID && a.is_main_character);
	expect(aliceMC, 'alice main character not found').toBeTruthy();
	expect(bobMC, 'bob main character not found').toBeTruthy();

	const hostLine = 'Welcome, honored guests!';
	const guestLine = 'A pleasure to be here.';
	const hostPost = await aliceCtx.request.post(`/api/tables/${tableId}/posts`, {
		data: { body: hostLine, speaking_as_asset_id: aliceMC!.id },
	});
	expect(hostPost.ok(), `host in-character post failed: ${await hostPost.text()}`).toBeTruthy();
	const guestPost = await bobCtx.request.post(`/api/tables/${tableId}/posts`, {
		data: { body: guestLine, speaking_as_asset_id: bobMC!.id },
	});
	expect(guestPost.ok(), `guest in-character post failed: ${await guestPost.text()}`).toBeTruthy();

	const alicePage = await aliceCtx.newPage();
	await alicePage.setViewportSize({ width: 390, height: 844 }); // mobile-first
	await visitTable(alicePage, tableId);
	await openPane(alicePage, 'Chat');
	const chat = alicePage.locator('[aria-label="Chat"]');
	await expect(chat).toBeVisible();

	// Both in-character lines render inside ONE scene container — the plan
	// itself, not a location/time turn-scene. (Alice's turn scene, which the table
	// needs before she may prepare, is in the feed too, so pick the plan's header.)
	const header = chat.locator('.scene-header', { hasText: 'Host Festivity' });
	await expect(header).toBeVisible();
	await expect(header).toBeDisabled(); // live

	await expect(chat.getByText(hostLine)).toBeVisible();
	await expect(chat.getByText(guestLine)).toBeVisible();
	await expect(chat.locator('.message.in-character', { hasText: hostLine })).toBeVisible();
	await expect(chat.locator('.message.in-character', { hasText: guestLine })).toBeVisible();

	await aliceCtx.close();
	await bobCtx.close();
});

/**
 * Takes a seeded Seek Answers plan from pending to resolved over the API, the
 * way seek_answers.spec.ts does (the plan flow isn't the subject here; how the
 * feed draws it is). Every pick is "declare a truth", so nothing is left for a
 * panel to do. A make is forced; the dice are genuinely random otherwise.
 */
async function resolveSeekAnswers(api: APIRequestContext, planID: number): Promise<void> {
	const resolve = await api.post(`/api/plans/${planID}/resolve`);
	expect(resolve.ok(), `resolve failed: ${await resolve.text()}`).toBeTruthy();
	const cast = await api.post(`/api/plans/${planID}/seek-cast-roll`, {
		data: { research: 'By candlelight.', learned: 'I read the harbour ledgers by candlelight.' },
	});
	expect(cast.ok(), `cast failed: ${await cast.text()}`).toBeTruthy();
	const { roll } = (await cast.json()) as { roll: { id: number } };
	const forced = await api.post('/api/dev/force-roll', { data: { roll_id: roll.id, outcome: 'make' } });
	expect(forced.ok(), `force-roll failed: ${await forced.text()}`).toBeTruthy();
	const { roll: forcedRoll } = (await forced.json()) as { roll: { result: number } };
	const result = forcedRoll.result;
	const choices = Array(result).fill('declare_truth');
	const choice = await api.post(`/api/plans/${planID}/make-choice`, { data: { result: 'make', choices } });
	expect(choice.ok(), `make-choice failed: ${await choice.text()}`).toBeTruthy();
	for (let i = 0; i < result; i++) {
		const truth = await api.post(`/api/plans/${planID}/declare-truth`, {
			data: { text: `A truth the ledgers kept (${i + 1}).` },
		});
		expect(truth.ok(), `declare-truth failed: ${await truth.text()}`).toBeTruthy();
	}
}

// A plan's resolution in the feed is one header row (the plan's mark, its name, the
// preparer's shape, a status word, a caret) with its lines behind a rule. The
// header is the only thing that is pressed, and it folds.
test("a plan's resolution is a header row that folds: name, preparer's shape, status", async ({ browser }) => {
	const reset = await pwRequest.newContext({ baseURL: E2E });
	const seedRes = await reset.post('/api/dev/seed', {
		data: {
			phase: 'main_event',
			players: ['alice', 'bob'],
			current_row: 5,
			plans: [{ preparer_idx: 0, plan_type: 'seek_answers', category: 'knowledge', row: 5, row_order: 0 }],
		},
	});
	expect(seedRes.ok(), `seed failed: ${await seedRes.text()}`).toBeTruthy();
	const { game_id: tableId } = await seedRes.json();
	track(tableId);
	await reset.dispose();

	const aliceCtx = await browser.newContext({ baseURL: E2E });
	await devLogin(aliceCtx.request, 'alice');
	const plansRes = await aliceCtx.request.get(`/api/tables/${tableId}/plans`);
	const { plans } = (await plansRes.json()) as { plans: { id: number; plan_type: string }[] };
	const planID = plans.find((p) => p.plan_type === 'seek_answers')!.id;
	await resolveSeekAnswers(aliceCtx.request, planID);

	// Everything has been seen, so the resolved span starts folded.
	const markerID = await newestPostID(aliceCtx.request, tableId);
	const mark = await aliceCtx.request.put(`/api/tables/${tableId}/read-marker`, {
		data: { last_read_post_id: markerID },
	});
	expect(mark.ok()).toBeTruthy();

	const alicePage = await aliceCtx.newPage();
	await alicePage.setViewportSize({ width: 375, height: 812 }); // mobile-first
	await visitTable(alicePage, tableId);
	await openPane(alicePage, 'Chat');
	const chat = alicePage.locator('[aria-label="Chat"]');

	const header = chat.locator(`.plan-header[data-plan-id="${planID}"]`);
	await expect(header).toBeVisible();
	// Name, then the preparer's shape (named for a screen reader), then the status.
	await expect(header).toContainText('Seek Answers');
	await expect(header.getByRole('img', { name: 'alice' })).toBeVisible();
	await expect(header.locator('.status-word')).toHaveText('Make');
	// The header is a tappable row, never a card: 44px tall at least, no box.
	const box = await header.boundingBox();
	expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
	expect(await header.evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe('0px');
	expect(await header.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgba(0, 0, 0, 0)');

	// Folded: the lines inside are not rendered, but the sentence behind the status
	// word stays, so a shut span still says how the plan landed.
	await expect(header).toHaveAttribute('aria-expanded', 'false');
	const group = chat
		.locator('.plan-group')
		.filter({ has: alicePage.locator(`.plan-header[data-plan-id="${planID}"]`) });
	await expect(group.getByText('succeeded', { exact: false })).toBeVisible();
	await expect(group.getByText('rolled', { exact: false })).toHaveCount(0);

	// Tapping the header unfolds it: the lines come back, behind a thin rule.
	await header.click();
	await expect(header).toHaveAttribute('aria-expanded', 'true');
	await expect(group.getByText('rolled', { exact: false }).first()).toBeVisible();
	const body = group.locator('.span-body');
	expect(await body.evaluate((el) => getComputedStyle(el).borderLeftWidth)).toBe('1px');
	expect(await body.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgba(0, 0, 0, 0)');

	await aliceCtx.close();
});

// The dot on Chat clears once the new messages have been on screen: on the tab
// on a phone (covered above), and on the column's name from three columns up,
// where there is no tab and the chat is always visible.
test('the dot on the Chat column name clears once new messages have been seen', async ({ browser }) => {
	const aliceCtx = await browser.newContext({ baseURL: E2E });
	const bobCtx = await browser.newContext({ baseURL: E2E });
	await devLogin(aliceCtx.request, 'alice');
	await devLogin(bobCtx.request, 'bob');
	const createRes = await aliceCtx.request.post('/api/tables');
	const { game } = await createRes.json();
	const tableId: number = game.id;
	track(tableId);
	await bobCtx.request.post('/api/tables/join', { data: { join_code: game.join_code } });
	await bobCtx.request.post(`/api/tables/${tableId}/posts`, { data: { body: 'waiting for you' } });

	const alicePage = await aliceCtx.newPage();
	await alicePage.setViewportSize({ width: 1280, height: 800 }); // three columns
	// Alice's report that she has read is held each time, so the dot is seen lit before it goes.
	let report!: () => void;
	let reported = new Promise<void>((done) => (report = done));
	await alicePage.route(/\/read-marker$/, async (route) => {
		await reported;
		await route.continue();
	});
	await visitTable(alicePage, tableId);
	const chat = alicePage.getByRole('complementary', { name: 'Chat' });
	// The column name carries the same blue dot as the tab would, and no number.
	const name = chat.locator('.pane-name');
	await expect(name).toContainText('Chat');
	await expect(chat.getByText('waiting for you')).toBeVisible();
	await expect(name).not.toContainText(/\d/);
	// It was on screen at the bottom of the feed, so the dot goes by itself.
	await expect(name.getByRole('img', { name: 'new messages' })).toBeVisible();
	report();
	await expect(name.getByRole('img', { name: 'new messages' })).toHaveCount(0, { timeout: 10_000 });
	reported = new Promise<void>((done) => (report = done));

	// A message that arrives while the column is on screen and at the bottom is
	// seen at once, so the dot does not linger.
	await bobCtx.request.post(`/api/tables/${tableId}/posts`, { data: { body: 'and another' } });
	await expect(chat.getByText('and another')).toBeVisible();
	await expect(name.getByRole('img', { name: 'new messages' })).toBeVisible();
	report();
	await expect(name.getByRole('img', { name: 'new messages' })).toHaveCount(0, { timeout: 10_000 });

	await aliceCtx.close();
	await bobCtx.close();
});

// Leaving the Chat pane must never mark what the reader has not seen as read. A tab
// switch is one tap, so it is easy to hit: parked on the "N new" divider with a long
// unread run below the fold, tapping Play used to flush a report of the NEWEST post
// and clear the dot for messages nobody had looked at.
test('switching tabs does not mark unread chat as read; reaching the bottom does', async ({ browser }) => {
	const aliceCtx = await browser.newContext({ baseURL: E2E });
	const bobCtx = await browser.newContext({ baseURL: E2E });
	await devLogin(aliceCtx.request, 'alice');
	await devLogin(bobCtx.request, 'bob');
	const createRes = await aliceCtx.request.post('/api/tables');
	const { game } = await createRes.json();
	const tableId: number = game.id;
	track(tableId);
	await bobCtx.request.post('/api/tables/join', { data: { join_code: game.join_code } });
	// Enough long messages that the unread run is several screens tall at 375px.
	const filler = 'a long enough line to wrap across a phone screen and take up real room ';
	for (let i = 0; i < 30; i++) {
		const res = await bobCtx.request.post(`/api/tables/${tableId}/posts`, {
			data: { body: `unread-${i}: ${filler}${filler}` },
		});
		expect(res.ok()).toBeTruthy();
	}
	const markerOf = async () => {
		const res = await aliceCtx.request.get(`/api/tables/${tableId}/posts`);
		return ((await res.json()) as { last_read_post_id: number }).last_read_post_id;
	};
	expect(await markerOf()).toBe(0);

	const alicePage = await aliceCtx.newPage();
	await alicePage.clock.install(); // before the page loads, so the read-report wait is on it
	const reports = countReadReports(alicePage);
	await alicePage.setViewportSize({ width: 375, height: 812 });
	await visitTable(alicePage, tableId);
	const tabs = alicePage.getByRole('navigation', { name: 'Panes' });
	const chatTab = tabs.getByRole('button', { name: 'Chat' });
	await expect(chatTab.getByRole('img', { name: 'new messages' })).toBeVisible();
	await chatTab.click();
	const chat = alicePage.locator('[aria-label="Chat"]');
	const feed = chat.locator('.feed');
	const divider = chat.getByRole('separator', { name: /new messages$/ });
	await expect(divider).toBeVisible();

	// Arriving lands on the divider, not at the bottom: the reader starts where the
	// new messages start and the newest ones are off screen.
	await expect(divider).toBeInViewport();

	// Parked at the divider, a long way from the bottom. Wait out the debounce: nothing
	// may be reported, because nothing past the fold was on screen.
	const away = await feed.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
	expect(away, 'the unread run must be longer than the screen for this test to mean anything').toBeGreaterThan(400);
	await letReadReportsFire(alicePage);
	expect(reports(), 'a report was sent from the divider').toBe(0);
	expect(await markerOf()).toBe(0);

	// Tap Play. This is the regression: the pane going away flushed the newest post.
	await tabs.getByRole('button', { name: 'Play' }).click();
	await letReadReportsFire(alicePage);
	expect(reports(), 'a tab switch sent a report').toBe(0);
	expect(await markerOf(), 'a tab switch marked unread messages as read').toBe(0);
	await expect(chatTab.getByRole('img', { name: 'new messages' })).toBeVisible();

	// Back in Chat, reaching the bottom is what clears it.
	await chatTab.click();
	await feed.evaluate((el) => {
		el.scrollTop = el.scrollHeight;
	});
	await expect.poll(markerOf, { timeout: 10_000 }).toBeGreaterThan(0);
	await expect(chatTab.getByRole('img', { name: 'new messages' })).toHaveCount(0, { timeout: 10_000 });

	await aliceCtx.close();
	await bobCtx.close();
});

// "Speaking as" is a popup, so it closes like one: choosing, Escape, or a tap outside.
test('the "Speaking as" list closes on Escape and on a tap outside', async ({ browser }) => {
	const reset = await pwRequest.newContext({ baseURL: E2E });
	const seedRes = await reset.post('/api/dev/seed', {
		data: { phase: 'main_event', players: ['alice', 'bob'] },
	});
	const { game_id: tableId } = await seedRes.json();
	track(tableId);
	await reset.dispose();
	const aliceCtx = await browser.newContext({ baseURL: E2E });
	await devLogin(aliceCtx.request, 'alice');
	// A scene is what gives alice a character to speak as.
	const sceneRes = await aliceCtx.request.post(`/api/tables/${tableId}/scenes`, {
		data: {
			situation: 'A quiet moment before the storm.',
			location_custom: 'The Mill',
			time_elapsed: 'days',
			present_peer_ids: [],
		},
	});
	expect(sceneRes.ok(), `create scene failed: ${await sceneRes.text()}`).toBeTruthy();

	const alicePage = await aliceCtx.newPage();
	await alicePage.setViewportSize({ width: 375, height: 812 });
	await visitTable(alicePage, tableId);
	await openPane(alicePage, 'Chat');
	const chat = alicePage.locator('[aria-label="Chat"]');
	const picker = chat.getByRole('button', { name: /Speaking as/ });
	const list = chat.getByRole('listbox');
	await expect(picker).toBeVisible();

	await picker.click();
	await expect(list).toBeVisible();
	await alicePage.keyboard.press('Escape');
	await expect(list).toHaveCount(0);
	// Focus went back to the control, not the message box, so no soft keyboard.
	await expect(picker).toBeFocused();
	await expect(chat.getByPlaceholder('Write a message…')).not.toBeFocused();

	await picker.click();
	await expect(list).toBeVisible();
	await chat.locator('.feed').click({ position: { x: 20, y: 20 } });
	await expect(list).toHaveCount(0);

	// Tapping the control itself still toggles it, and a choice still closes it.
	await picker.click();
	await expect(list).toBeVisible();
	await picker.click();
	await expect(list).toHaveCount(0);
	await picker.click();
	await list.getByRole('option').first().click();
	await expect(list).toHaveCount(0);

	await aliceCtx.close();
});

// Anyone who controls a peer in the scene may speak as it (the server allows it),
// so the picker is not the focus player's alone. Here bob is not the focus player:
// alice put his main character in the scene, which hands it to him.
test('a non-focus player who controls a peer in the scene gets the "Speaking as" picker', async ({ browser }) => {
	const reset = await pwRequest.newContext({ baseURL: E2E });
	const seedRes = await reset.post('/api/dev/seed', {
		data: { phase: 'main_event', players: ['alice', 'bob', 'carol'] },
	});
	const { game_id: tableId } = await seedRes.json();
	track(tableId);
	await reset.dispose();

	const aliceCtx = await browser.newContext({ baseURL: E2E });
	const bobCtx = await browser.newContext({ baseURL: E2E });
	await devLogin(aliceCtx.request, 'alice');
	await devLogin(bobCtx.request, 'bob');

	const assetsRes = await bobCtx.request.get(`/api/tables/${tableId}/assets`);
	const { assets } = (await assetsRes.json()) as { assets: { id: number; name: string; is_main_character: boolean }[] };
	const bobsMC = assets.find((a) => a.is_main_character && a.name.startsWith('bob'));
	expect(bobsMC, 'bob has a main character').toBeTruthy();

	const sceneRes = await aliceCtx.request.post(`/api/tables/${tableId}/scenes`, {
		data: {
			situation: 'A quiet moment before the storm.',
			location_custom: 'The Mill',
			time_elapsed: 'days',
			present_peer_ids: [bobsMC!.id],
		},
	});
	expect(sceneRes.ok(), `create scene failed: ${await sceneRes.text()}`).toBeTruthy();

	const bobPage = await bobCtx.newPage();
	await bobPage.setViewportSize({ width: 375, height: 812 });
	await visitTable(bobPage, tableId);
	await openPane(bobPage, 'Chat');
	const chat = bobPage.locator('[aria-label="Chat"]');
	const picker = chat.getByRole('button', { name: /Speaking as/ });
	await expect(picker).toBeVisible();
	await picker.click();
	const options = chat.getByRole('listbox').getByRole('option');
	await expect(options).toHaveCount(2); // his character, and himself

	// Speaking in character posts as it.
	await options.filter({ hasText: bobsMC!.name }).click();
	await chat.getByPlaceholder('Write a message…').fill('A word, if I may.');
	await chat.getByRole('button', { name: 'Send' }).click();
	await expect(chat.getByText('A word, if I may.')).toBeVisible();
	const sent = await savedPost(bobCtx.request, tableId, 'A word, if I may.');
	expect(sent.speaking_as_asset_id).toBe(bobsMC!.id);

	await aliceCtx.close();
	await bobCtx.close();
});

// The composer. Send is greyed out until there is something to send, and the
// keyboard opens only when the box is tapped, never because the chat arrived.
test('Send is greyed out until there is text, and the keyboard never opens on its own', async ({ browser }) => {
	const reset = await pwRequest.newContext({ baseURL: E2E });
	const seedRes = await reset.post('/api/dev/seed', {
		data: { phase: 'main_event', players: ['alice', 'bob'] },
	});
	const { game_id: tableId } = await seedRes.json();
	track(tableId);
	await reset.dispose();

	const aliceCtx = await browser.newContext({ baseURL: E2E });
	await devLogin(aliceCtx.request, 'alice');
	const alicePage = await aliceCtx.newPage();
	await alicePage.setViewportSize({ width: 375, height: 812 }); // mobile-first
	await visitTable(alicePage, tableId);
	await openPane(alicePage, 'Chat');
	const chat = alicePage.locator('[aria-label="Chat"]');
	const box = chat.getByPlaceholder('Write a message…');
	const send = chat.getByRole('button', { name: 'Send' });
	await expect(box).toBeVisible();

	// Arriving on the chat opens no keyboard: nothing in it has focus.
	await expect(box).not.toBeFocused();

	// Greyed out: the house button's disabled look (raised-twice fill, faint text,
	// no border), not the main button's deep gold, and not faded by opacity.
	await expect(send).toBeDisabled();
	const greyed = await send.evaluate((el) => {
		const cs = getComputedStyle(el);
		return { opacity: cs.opacity, border: cs.borderTopColor, bg: cs.backgroundColor };
	});
	expect(greyed.opacity).toBe('1');
	await box.fill('   ');
	await expect(send).toBeDisabled(); // whitespace is not a message
	await box.fill('hello');
	await expect(send).toBeEnabled();
	const live = await send.evaluate((el) => getComputedStyle(el).backgroundColor);
	expect(live).not.toBe(greyed.bg); // the main button is a different fill than the greyed one

	// The box is a 16px input at least 44px tall: iOS zooms the page for anything smaller.
	const size = await box.evaluate((el) => {
		const cs = getComputedStyle(el);
		return { font: cs.fontSize, height: el.getBoundingClientRect().height };
	});
	expect(size.font).toBe('16px');
	expect(size.height).toBeGreaterThanOrEqual(44);

	await aliceCtx.close();
});

// Composer focus retention. Sending must not blur the compose box — people
// fire off several messages in a row, and on mobile a blur closes the soft
// keyboard that a later programmatic .focus() can't reopen (it happens past
// the user gesture). Two specific regressions are pinned here: `disabled` on
// the textarea while the POST is in flight (disabling a focused element
// blurs it), and the Send button taking focus on click and then going
// disabled as the box empties (dropping focus to <body>).
test('composer keeps focus after sending, via Enter and via the Send button', async ({ browser }) => {
	const reset = await pwRequest.newContext({ baseURL: E2E });
	const seedRes = await reset.post('/api/dev/seed', {
		data: { phase: 'main_event', players: ['alice', 'bob'] },
	});
	const { game_id: tableId } = await seedRes.json();
	track(tableId);
	await reset.dispose();

	const aliceCtx = await browser.newContext({ baseURL: E2E });
	await devLogin(aliceCtx.request, 'alice');

	const alicePage = await aliceCtx.newPage();
	await alicePage.setViewportSize({ width: 390, height: 844 }); // mobile-first
	await visitTable(alicePage, tableId);
	await openPane(alicePage, 'Chat');
	const chat = alicePage.locator('[aria-label="Chat"]');
	await expect(chat).toBeVisible();

	const box = chat.getByPlaceholder('Write a message…');
	await box.click();
	await expect(box).toBeFocused();

	await box.fill('first message');
	await box.press('Enter');
	await expect(chat.getByText('first message')).toBeVisible();
	await expect(box).toHaveValue('');
	await expect(box).toBeFocused();

	await box.fill('second message');
	await chat.getByRole('button', { name: 'Send' }).click();
	await expect(chat.getByText('second message')).toBeVisible();
	await expect(box).toHaveValue('');
	await expect(box).toBeFocused();

	await aliceCtx.close();
});

// ── Pings, and a peer's Says / Does (owner, 2026-12-05) ─────────────────────

/** Picks who the box speaks as, from the "Speaking as" list (a new box in a scene speaks as your
 *  first character). `exact` for yourself: your name is also in your characters' names. */
async function speakAs(chat: import('@playwright/test').Locator, name: string, exact = false) {
	await chat.getByRole('button', { name: /Speaking as/ }).click();
	await chat.locator('.persona-menu').getByRole('option', { name, exact }).click();
}

/** Seeds alice/bob/carol with a turn scene: alice (focus) speaks for her own main
 *  character, bob and carol for theirs, and "Lady Wren" is alice's own non-main
 *  peer, which a scene leaves unclaimed. */
async function seedPeerScene(browser: import('@playwright/test').Browser) {
	const reset = await pwRequest.newContext({ baseURL: E2E });
	const seedRes = await reset.post('/api/dev/seed', {
		data: { phase: 'main_event', players: ['alice', 'bob', 'carol'] },
	});
	const { game_id: tableId } = await seedRes.json();
	track(tableId);
	await reset.dispose();
	const aliceCtx = await browser.newContext({ baseURL: E2E });
	const bobCtx = await browser.newContext({ baseURL: E2E });
	await devLogin(aliceCtx.request, 'alice');
	await devLogin(bobCtx.request, 'bob');
	const wren = await aliceCtx.request.post(`/api/dev/tables/${tableId}/assets`, {
		data: { asset_type: 'peer', name: 'Lady Wren', is_main_character: false, marginalia: ['a quiet watcher'] },
	});
	expect(wren.ok(), `asset: ${await wren.text()}`).toBeTruthy();
	const wrenID = (await wren.json()).asset.id as number;
	const { assets } = (await (await aliceCtx.request.get(`/api/tables/${tableId}/assets`)).json()) as {
		assets: { id: number; name: string; is_main_character: boolean }[];
	};
	const mc = (who: string) => assets.find((a) => a.is_main_character && a.name.startsWith(who))!;
	const sceneRes = await aliceCtx.request.post(`/api/tables/${tableId}/scenes`, {
		data: {
			situation: 'A quiet moment before the storm.',
			location_custom: 'The Mill',
			time_elapsed: 'days',
			present_peer_ids: [mc('bob').id, mc('carol').id, wrenID],
		},
	});
	expect(sceneRes.ok(), `scene: ${await sceneRes.text()}`).toBeTruthy();
	return { tableId, aliceCtx, bobCtx, bobMC: mc('bob'), aliceMC: mc('alice') };
}

// Who the box starts as, in a scene (owner, 2026-12-27; lib/chat/chatSpeaker has the rules).

test('a scene starts the box on your first peer; your pick holds through a reload, and the next scene starts over', async ({
	browser,
}) => {
	const { tableId, aliceCtx, bobCtx, bobMC } = await seedPeerScene(browser);
	const page = await bobCtx.newPage();
	await page.setViewportSize({ width: 375, height: 812 });
	await visitTable(page, tableId);
	await openPane(page, 'Chat');
	const chat = page.locator('[aria-label="Chat"]');
	const picker = chat.getByRole('button', { name: /Speaking as/ });
	const box = chat.getByPlaceholder('Write a message…');
	const asPeer = `Speaking as ${bobMC.name}`;

	await expect(picker).toHaveAccessibleName(asPeer);
	await expect(chat.getByRole('radio', { name: 'Says' })).toHaveAttribute('aria-checked', 'true');

	// Words started as the peer stay the peer's, typed and after a reload.
	await box.pressSequentially('I kneel');
	await expect(picker).toHaveAccessibleName(asPeer);
	await reloadTable(page);
	await openPane(page, 'Chat');
	await expect(box).toHaveValue('I kneel');
	await expect(picker).toHaveAccessibleName(asPeer);
	await box.fill('');

	await speakAs(chat, 'bob', true);
	await expect(picker).toHaveAccessibleName('Speaking as bob');
	await reloadTable(page);
	await openPane(page, 'Chat');
	await expect(picker).toHaveAccessibleName('Speaking as bob');

	const end = await aliceCtx.request.post(`/api/tables/${tableId}/end-scene`, { data: { record_line: 'It ends.' } });
	expect(end.ok(), `end scene: ${await end.text()}`).toBeTruthy();
	await expect(picker).toHaveCount(0);
	await advanceTo(aliceCtx.request, tableId, 2);
	const next = await aliceCtx.request.post(`/api/tables/${tableId}/scenes`, {
		data: { situation: 'Later.', location_custom: 'The Mill', time_elapsed: 'days', present_peer_ids: [bobMC.id] },
	});
	expect(next.ok(), `next scene: ${await next.text()}`).toBeTruthy();
	await expect(picker).toHaveAccessibleName(asPeer);

	await aliceCtx.close();
	await bobCtx.close();
});

test('words in the box when a scene starts stay yours, through a reload, until they are sent', async ({ browser }) => {
	const reset = await pwRequest.newContext({ baseURL: E2E });
	const seedRes = await reset.post('/api/dev/seed', { data: { phase: 'main_event', players: ['alice', 'bob'] } });
	const { game_id: tableId } = await seedRes.json();
	track(tableId);
	await reset.dispose();
	const aliceCtx = await browser.newContext({ baseURL: E2E });
	const bobCtx = await browser.newContext({ baseURL: E2E });
	await devLogin(aliceCtx.request, 'alice');
	await devLogin(bobCtx.request, 'bob');
	const { assets } = (await (await aliceCtx.request.get(`/api/tables/${tableId}/assets`)).json()) as {
		assets: { id: number; name: string; is_main_character: boolean }[];
	};
	const bobMC = assets.find((a) => a.is_main_character && a.name.startsWith('bob'))!;

	const page = await bobCtx.newPage();
	await page.setViewportSize({ width: 375, height: 812 });
	await visitTable(page, tableId);
	await openPane(page, 'Chat');
	const chat = page.locator('[aria-label="Chat"]');
	const picker = chat.getByRole('button', { name: /Speaking as/ });
	const box = chat.getByPlaceholder('Write a message…');
	await box.pressSequentially('brb');

	const scene = await aliceCtx.request.post(`/api/tables/${tableId}/scenes`, {
		data: { situation: 'A moment.', location_custom: 'The Mill', time_elapsed: 'days', present_peer_ids: [bobMC.id] },
	});
	expect(scene.ok(), `scene: ${await scene.text()}`).toBeTruthy();
	await expect(picker).toHaveAccessibleName('Speaking as bob');
	await reloadTable(page);
	await openPane(page, 'Chat');
	await expect(box).toHaveValue('brb');
	await expect(picker).toHaveAccessibleName('Speaking as bob');

	await box.press('Enter');
	await expect(picker).toHaveAccessibleName(`Speaking as ${bobMC.name}`);
	expect((await savedPost(bobCtx.request, tableId, 'brb')).speaking_as_asset_id).toBeNull();

	await aliceCtx.close();
	await bobCtx.close();
});

test('alice pings bob from the @ list: bob gets the red dot and the marked post', async ({ browser }) => {
	const reset = await pwRequest.newContext({ baseURL: E2E });
	const seedRes = await reset.post('/api/dev/seed', {
		data: { phase: 'main_event', players: ['alice', 'bob'] },
	});
	const { game_id: tableId } = await seedRes.json();
	track(tableId);
	await reset.dispose();
	const aliceCtx = await browser.newContext({ baseURL: E2E });
	const bobCtx = await browser.newContext({ baseURL: E2E });
	await devLogin(aliceCtx.request, 'alice');
	await devLogin(bobCtx.request, 'bob');

	const bobPage = await bobCtx.newPage();
	await bobPage.setViewportSize({ width: 375, height: 812 });
	await visitTable(bobPage, tableId); // opens on Play: the Chat tab is what carries the dot
	const chatTab = bobPage.locator('.pane-tab[data-pane="chat"]');
	await expect(chatTab).toBeVisible();

	const alicePage = await aliceCtx.newPage();
	await alicePage.setViewportSize({ width: 375, height: 812 });
	await visitTable(alicePage, tableId);
	await openPane(alicePage, 'Chat');
	const chat = alicePage.locator('[aria-label="Chat"]');
	const box = chat.getByPlaceholder('Write a message…');
	const menu = chat.locator('.mention-menu');

	// Typing "@" opens the list for the players at the table: bob, not alice.
	await box.click();
	await box.pressSequentially('Over to you, @bo');
	await expect(menu).toBeVisible();
	await expect(menu.getByRole('tab', { selected: true })).toHaveText('Ping a player');
	await expect(menu.getByRole('option')).toHaveCount(1);
	await expect(menu.getByRole('option').first()).toContainText('bob');
	// The keyboard picks: Enter inserts the plain name, and does not send.
	await box.press('Enter');
	await expect(menu).toHaveCount(0);
	await expect(box).toHaveValue('Over to you, @bob ');
	await box.pressSequentially('what next?');
	await box.press('Enter');
	await expect(chat.getByText('what next?')).toBeVisible();

	// The server stored the token, and says it pings bob.
	const sent = await savedPost(aliceCtx.request, tableId, 'what next?');
	expect(sent.body).toMatch(/^Over to you, <@p:\d+> what next\?$/);
	expect(sent.mentioned_player_ids).toHaveLength(1);

	// Bob: the Chat tab wears the RED badge (not the blue dot), and Play's clock is untouched.
	await expect(chatTab.locator('.corner-mark[data-tone="act"]')).toBeVisible();
	await expect(chatTab.locator('.corner-mark[data-tone="new"]')).toHaveCount(0);
	await openPane(bobPage, 'Chat');
	const bobChat = bobPage.locator('[aria-label="Chat"]');
	const marked = bobChat.locator('.message.mentions-me', { hasText: 'what next?' });
	await expect(marked).toBeVisible();
	await expect(marked).toContainText('mentions you');
	// The token reads as bob's own name, in his colour, never as raw text.
	await expect(marked).toContainText('@bob');
	await expect(marked).not.toContainText('<@p:');
	// Alice's own post is not marked for her.
	await expect(alicePage.locator('.message.mentions-me')).toHaveCount(0);

	// Reading clears the dot; the post keeps its mark.
	await expect(chatTab.locator('.corner-mark')).toHaveCount(0, { timeout: 10_000 });
	await expect(marked).toBeVisible();

	await aliceCtx.close();
	await bobCtx.close();
});

test("a peer's Says and Does posts render as drawn, and the typing line names the peer", async ({ browser }) => {
	const { tableId, aliceCtx, bobCtx, aliceMC } = await seedPeerScene(browser);
	const bobPage = await bobCtx.newPage();
	await bobPage.setViewportSize({ width: 375, height: 812 });
	await visitTable(bobPage, tableId);
	await openPane(bobPage, 'Chat');
	const bobChat = bobPage.locator('[aria-label="Chat"]');

	const alicePage = await aliceCtx.newPage();
	await alicePage.setViewportSize({ width: 375, height: 812 });
	await visitTable(alicePage, tableId);
	await openPane(alicePage, 'Chat');
	const chat = alicePage.locator('[aria-label="Chat"]');
	const box = chat.getByPlaceholder('Write a message…');
	const toggle = chat.getByRole('radiogroup', { name: 'How the peer speaks' });

	// The box starts on her peer, so the toggle is there; as herself there is none.
	await expect(toggle).toBeVisible();
	await speakAs(chat, 'alice', true);
	await expect(toggle).toHaveCount(0);
	await speakAs(chat, aliceMC.name);
	// The toggle shows while she speaks as her peer, on Says, with the grey “…” in the box.
	await expect(toggle).toBeVisible();
	await expect(toggle.getByRole('radio', { name: 'Says' })).toHaveAttribute('aria-checked', 'true');
	await expect(chat.locator('.ghost')).toContainText('“…”');

	// Typing: the others read the peer's name, not alice's.
	await box.click();
	await box.pressSequentially('Well met');
	await expect(chat.locator('.ghost-affix').first()).toHaveText('“');
	await expect(bobChat.locator('.typing')).toContainText(`${aliceMC.name} is writing…`);
	await box.press('Enter');
	const says = bobChat.locator('.message', { hasText: 'Well met' });
	await expect(says).toContainText('“Well met”');
	await expect(says.locator('.msg-byline em.asset-name')).toHaveText(aliceMC.name);

	// Does: the peer's name in grey, then her words; the feed runs them into one paragraph.
	await toggle.getByRole('radio', { name: 'Does' }).click();
	await expect(chat.locator('.ghost')).toContainText(`${aliceMC.name} …`);
	await box.click();
	await box.pressSequentially('bows low.');
	await box.press('Enter');
	const does = bobChat.locator('.message .msg-does', { hasText: 'bows low.' });
	await expect(does).toBeVisible();
	await expect(does.locator('em.asset-name')).toHaveText(aliceMC.name);
	await expect(does).not.toContainText('“');
	await expect(bobChat.locator('.message', { hasText: 'bows low.' }).locator('.msg-byline')).toHaveCount(0);

	// The server has both voices; the toggle stayed where it was put.
	const posts = (await (await aliceCtx.request.get(`/api/tables/${tableId}/posts`)).json()) as {
		posts: { body: string; voice: string | null }[];
	};
	expect(posts.posts.find((p) => p.body === 'Well met')?.voice).toBe('says');
	expect(posts.posts.find((p) => p.body === 'bows low.')?.voice).toBe('does');
	await expect(toggle.getByRole('radio', { name: 'Does' })).toHaveAttribute('aria-checked', 'true');

	await aliceCtx.close();
	await bobCtx.close();
});

test("the @ list as a peer names the scene's other peers and greys out one nobody speaks for", async ({ browser }) => {
	const { tableId, aliceCtx, bobCtx, bobMC, aliceMC } = await seedPeerScene(browser);
	const alicePage = await aliceCtx.newPage();
	await alicePage.setViewportSize({ width: 375, height: 812 });
	await visitTable(alicePage, tableId);
	await openPane(alicePage, 'Chat');
	const chat = alicePage.locator('[aria-label="Chat"]');
	const box = chat.getByPlaceholder('Write a message…');
	const menu = chat.locator('.mention-menu');

	await speakAs(chat, aliceMC.name);
	// The @ button opens it too.
	await chat.getByRole('button', { name: 'Ping someone or name an asset' }).click();
	await expect(menu).toBeVisible();
	await expect(menu.getByRole('tab', { selected: true })).toHaveText('Ping a peer');
	// Everyone else's peer; never the one she speaks as.
	const options = menu.getByRole('option');
	await expect(options).toHaveCount(3);
	const wren = options.filter({ hasText: 'Lady Wren' });
	await expect(wren).toHaveAttribute('aria-disabled', 'true');
	await expect(wren).toContainText('unclaimed: nobody speaks for them');
	await expect(options.filter({ hasText: bobMC.name })).not.toHaveAttribute('aria-disabled', 'true');

	// A greyed-out row can't be picked; a tap on a real one inserts the plain name.
	await wren.click({ force: true });
	await expect(box).toHaveValue('@');
	await options.filter({ hasText: bobMC.name }).click();
	await expect(box).toHaveValue(`@${bobMC.name} `);
	await expect(menu).toHaveCount(0);

	// Sent, it pings bob, who controls that peer: its token resolves to bob.
	await box.pressSequentially('a word?');
	await box.press('Enter');
	await expect(chat.getByText('a word?')).toBeVisible();
	const sent = await savedPost(aliceCtx.request, tableId, 'a word?');
	expect(sent.body).toMatch(/^<@a:\d+> a word\?$/);
	expect(sent.mentioned_player_ids).toHaveLength(1);

	await aliceCtx.close();
	await bobCtx.close();
});

test('Escape closes the @ list only for that "@": a send, or the "@" going away, lets the next one open', async ({
	browser,
}) => {
	const reset = await pwRequest.newContext({ baseURL: E2E });
	const seedRes = await reset.post('/api/dev/seed', {
		data: { phase: 'main_event', players: ['alice', 'bob'] },
	});
	const { game_id: tableId } = await seedRes.json();
	track(tableId);
	await reset.dispose();
	const aliceCtx = await browser.newContext({ baseURL: E2E });
	await devLogin(aliceCtx.request, 'alice');
	const page = await aliceCtx.newPage();
	await page.setViewportSize({ width: 375, height: 812 });
	await visitTable(page, tableId);
	await openPane(page, 'Chat');
	const chat = page.locator('[aria-label="Chat"]');
	const box = chat.getByPlaceholder('Write a message…');
	const menu = chat.locator('.mention-menu');

	// Escape shuts the list for this "@", and typing on keeps it shut.
	await box.click();
	await box.pressSequentially('@');
	await expect(menu).toBeVisible();
	await box.press('Escape');
	await expect(menu).toHaveCount(0);
	await box.pressSequentially('bo');
	await expect(menu).toHaveCount(0);

	// A send starts over: the next message's "@" opens the list again, at the same index.
	await box.press('Enter');
	await expect(chat.getByText('@bo')).toBeVisible();
	await box.pressSequentially('@');
	await expect(menu).toBeVisible();

	// A tap on the list's tab keeps the box's focus: the list stays and so does the keyboard.
	await menu.getByRole('tab', { name: 'Ping a player' }).click();
	await expect(menu).toBeVisible();
	await expect(box).toBeFocused();

	// So does deleting the "@" and typing it again.
	await box.press('Escape');
	await expect(menu).toHaveCount(0);
	await box.press('Backspace');
	await box.pressSequentially('@');
	await expect(menu).toBeVisible();
});

test('"#" names an asset: the tabs, a pick that Enter then sends, and no ping', async ({ browser }) => {
	const tableId = await seedTable(['alice', 'bob']);
	const { ctx, page, chat } = await chatPage(browser, 'alice', tableId);
	for (const name of ['The Mill', 'The Mill at Ravensmoor']) {
		const made = await ctx.request.post(`/api/dev/tables/${tableId}/assets`, {
			data: { asset_type: 'holding', name, marginalia: ['A note.'] },
		});
		expect(made.ok(), `asset: ${await made.text()}`).toBeTruthy();
	}
	const box = chat.getByPlaceholder('Write a message…');
	const menu = chat.locator('.mention-menu');

	// A name no player has, after "@": the layer stays for the other tab, and Enter does nothing.
	await box.click();
	await box.pressSequentially('@mill');
	await expect(menu).toContainText('No player by that name');
	await box.press('Enter');
	await expect(box).toHaveValue('@mill');
	// The tab swaps the symbol, keeping the letters and the box's focus.
	await menu.getByRole('tab', { name: 'Name an asset' }).click();
	await expect(box).toHaveValue('#mill');
	await expect(box).toBeFocused();
	await menu.getByRole('option', { name: 'The Mill', exact: false }).first().click();
	await expect(box).toHaveValue('#The Mill ');
	// Settled, though The Mill at Ravensmoor begins the same way; after a reload too, and Enter sends.
	await expect(menu).toHaveCount(0);
	await reloadTable(page);
	await openPane(page, 'Chat');
	await expect(box).toHaveValue('#The Mill ');
	await box.press('End');
	await expect(menu).toHaveCount(0);
	await box.press('Enter');
	await expect(box).toHaveValue('');

	// Punctuation typed right after a pick takes the pick's space.
	await box.pressSequentially('#ravens');
	await box.press('Enter');
	await box.pressSequentially("'s wheel");
	await expect(box).toHaveValue("#The Mill at Ravensmoor's wheel");
	await box.press('Enter');

	const first = await savedPost(ctx.request, tableId, "'s wheel");
	expect(first.body).toMatch(/^#<@a:\d+>'s wheel$/);
	expect(first.mentioned_player_ids).toHaveLength(0);
	const line = chat.locator('.message', { hasText: 'wheel' });
	await expect(line.locator('.msg-body')).toContainText("The Mill at Ravensmoor's wheel");
	await expect(line.locator('.msg-body')).not.toContainText('#');

	// The edit field shows the "#" again, and Save keeps the token.
	await box.press('ArrowUp');
	const edit = chat.getByRole('textbox', { name: 'Edit your message' });
	await expect(edit).toHaveValue("#The Mill at Ravensmoor's wheel");
	await edit.press('End');
	await edit.pressSequentially(' turns');
	await edit.press('Enter');
	await expect(edit).toHaveCount(0);
	const edited = await savedPost(ctx.request, tableId, 'turns');
	expect(edited.body).toMatch(/^#<@a:\d+>'s wheel turns$/);

	// A window too short for the feed to hold the list over an edit of several lines: the
	// list leaves the feed, and its tabs stay on screen.
	await page.setViewportSize({ width: 375, height: 420 });
	await box.press('ArrowUp');
	await edit.press('End');
	await edit.pressSequentially(' and on, and on, and on, and on, and on #');
	// Asked of the screen, not tapped: a tap first scrolls the feed until the tab shows.
	await expect
		.poll(() =>
			menu.getByRole('tab', { name: 'Ping a player' }).evaluate((tab) => {
				const at = tab.getBoundingClientRect();
				return tab.contains(document.elementFromPoint(at.x + at.width / 2, at.y + at.height / 2));
			}),
		)
		.toBe(true);

	await ctx.close();
});

/** alice on the chat of a table that holds these holdings of hers, so "#" has something to list. */
async function namingPage(browser: import('@playwright/test').Browser, tableId: number, holdings: string[]) {
	const at = await chatPage(browser, 'alice', tableId);
	const ids: number[] = [];
	for (const name of holdings) {
		const made = await at.ctx.request.post(`/api/dev/tables/${tableId}/assets`, {
			data: { asset_type: 'holding', name, marginalia: ['A note.'] },
		});
		expect(made.ok(), `asset: ${await made.text()}`).toBeTruthy();
		ids.push((await made.json()).asset.id);
	}
	const box = at.chat.getByPlaceholder('Write a message…');
	const menu = at.chat.locator('.mention-menu');
	const pick = async (typed: string, name: string) => {
		await box.pressSequentially(typed);
		await menu.getByRole('option', { name }).first().click();
	};
	return { ...at, ids, box, menu, pick };
}

test('a pick keeps its place when words are typed before it, so Enter still sends', async ({ browser }) => {
	const tableId = await seedTable(['alice', 'bob']);
	const { ctx, box, menu, pick } = await namingPage(browser, tableId, ['The Mill', 'The Mill at Ravensmoor']);
	await pick('#mill', 'The Mill');
	await box.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(0, 0));
	await box.pressSequentially('Ask at ');
	await expect(box).toHaveValue('Ask at #The Mill ');
	await caretTo(box);
	await expect(menu).toHaveCount(0);
	await box.press('Enter');
	await expect(box).toHaveValue('');
	await ctx.close();
});

/** The caret to `at` in the box, or to the end, and a key for the field to notice. */
async function caretTo(box: import('@playwright/test').Locator, at?: number) {
	await box.evaluate((el: HTMLTextAreaElement, to) => {
		el.setSelectionRange(to ?? el.value.length, to ?? el.value.length);
	}, at);
	await box.press('Shift');
}

test('the @ button puts its @ before a picked name, which stays settled', async ({ browser }) => {
	const tableId = await seedTable(['alice', 'bob']);
	const { ctx, chat, box, menu, pick } = await namingPage(browser, tableId, ['The Mill', 'The Mill at Ravensmoor']);
	await box.pressSequentially('go ');
	await pick('#mill', 'The Mill');
	await caretTo(box, 0);
	await chat.getByRole('button', { name: 'Ping someone or name an asset' }).click();
	await expect(box).toHaveValue('@go #The Mill ');
	await caretTo(box);
	await expect(menu).toHaveCount(0);
	await box.press('Enter');
	await expect(box).toHaveValue('');
	await ctx.close();
});

test('a second name picked before the first leaves the first one settled', async ({ browser }) => {
	const tableId = await seedTable(['alice', 'bob']);
	const { ctx, box, menu, ids, pick } = await namingPage(browser, tableId, ['The Mill', 'The Mill at Ravensmoor']);
	await box.pressSequentially('go ');
	await pick('#mill', 'The Mill');
	await caretTo(box, 0);
	await pick('#ravens', 'The Mill at Ravensmoor');
	await expect(box).toHaveValue('#The Mill at Ravensmoor go #The Mill ');
	await caretTo(box);
	await expect(menu).toHaveCount(0);
	await box.press('Enter');
	await expect(box).toHaveValue('');
	expect((await savedPost(ctx.request, tableId, ' go ')).body).toBe(`#<@a:${ids[1]}> go #<@a:${ids[0]}>`);
	await ctx.close();
});

test('the pick’s space goes only once the keyboard has finished composing the full stop', async ({ browser }) => {
	const tableId = await seedTable(['alice', 'bob']);
	const { ctx, page, box, pick } = await namingPage(browser, tableId, ['The Mill']);
	await pick('#mill', 'The Mill');
	await expect(box).toHaveValue('#The Mill ');
	// As a phone keyboard does it: the character is composed, then committed.
	const keyboard = await page.context().newCDPSession(page);
	await keyboard.send('Input.imeSetComposition', { text: '.', selectionStart: 1, selectionEnd: 1 });
	await expect(box).toHaveValue('#The Mill .');
	await keyboard.send('Input.insertText', { text: '.' });
	await expect(box).toHaveValue('#The Mill.');
	await box.press('Enter');
	expect((await savedPost(ctx.request, tableId, '>.')).body).toMatch(/^#<@a:\d+>\.$/);
	await ctx.close();
});

test('the other tab starts at its first row, though it has as many', async ({ browser }) => {
	// A lobby: two other players to ping, and two assets, its main characters not yet named.
	const tableId = await seedLobby(['alice', 'bob', 'carol']);
	const { ctx, box, menu } = await namingPage(browser, tableId, ['Alpha Hall', 'Bravo Hall']);
	await box.pressSequentially('@');
	const rows = menu.getByRole('option');
	await expect(rows).toHaveCount(2);
	await box.press('ArrowDown');
	await expect(rows.nth(1)).toHaveAttribute('aria-selected', 'true');
	await menu.getByRole('tab', { name: 'Name an asset' }).click();
	await expect(rows).toHaveText([/Alpha\s+Hall/, /Bravo\s+Hall/]);
	await expect(rows.nth(0)).toHaveAttribute('aria-selected', 'true');
	await ctx.close();
});

test('a message naming an asset does not move the marked row of an open list', async ({ browser }) => {
	const tableId = await seedTable(['alice', 'bob']);
	const { ctx, chat, box, menu, ids } = await namingPage(browser, tableId, ['Alpha Hall', 'Bravo Hall']);
	const bob = await browser.newContext({ baseURL: E2E });
	await devLogin(bob.request, 'bob');
	const say = async (id: number, words: string) => {
		const res = await bob.request.post(`/api/tables/${tableId}/posts`, {
			data: { body: `${words} #<@a:${id}>` },
		});
		expect(res.ok(), `post: ${await res.text()}`).toBeTruthy();
		await expect(chat.getByText(words)).toBeVisible();
	};
	await say(ids[0], 'first-named');
	await box.pressSequentially('#');
	await box.press('ArrowDown');
	const marked = menu.getByRole('option', { selected: true }).locator('.asset-name');
	const name = (await marked.textContent())!;
	await say(ids[1], 'then-named');
	await expect(marked).toHaveText(name);
	await box.press('Enter');
	await expect(box).toHaveValue(`#${name} `);
	await bob.close();
	await ctx.close();
});

// ── Editing and deleting messages, and the long-press sheet ──────────────────
// Owner, 2026-12-05 and 2026-12-23 ("Editing a chat message"): your own messages
// until the next row begins, and always your latest one to edit, in place, with
// "(edited)"; ↑ on a keyboard, a long-press or the "⋯" for the sheet.

/** A table still in its lobby, the first of `players` its host. */
async function seedLobby(players: string[]) {
	const [host, ...rest] = await Promise.all(
		players.map(async (name) => {
			const api = await pwRequest.newContext({ baseURL: E2E });
			await devLogin(api, name);
			return api;
		}),
	);
	const { game } = await (await host.post('/api/tables')).json();
	track(game.id);
	for (const api of rest) await api.post('/api/tables/join', { data: { join_code: game.join_code } });
	for (const api of [host, ...rest]) await api.dispose();
	return game.id as number;
}

async function seedTable(players: string[]) {
	const reset = await pwRequest.newContext({ baseURL: E2E });
	const seedRes = await reset.post('/api/dev/seed', { data: { phase: 'main_event', players } });
	const { game_id: tableId } = await seedRes.json();
	track(tableId);
	await reset.dispose();
	return tableId as number;
}

async function chatPage(
	browser: import('@playwright/test').Browser,
	who: string,
	tableId: number,
	{ clock = false } = {},
) {
	const ctx = await browser.newContext({ baseURL: E2E, permissions: ['clipboard-read', 'clipboard-write'] });
	await devLogin(ctx.request, who);
	const page = await ctx.newPage();
	// Before the page loads, so every timer it arms is on the fake clock. Only for the
	// specs that move time (long presses, the read-report wait); time still flows by itself.
	if (clock) await page.clock.install();
	const reports = countReadReports(page);
	await page.setViewportSize({ width: 375, height: 812 });
	await visitTable(page, tableId);
	await openPane(page, 'Chat');
	return { ctx, page, chat: page.locator('[aria-label="Chat"]'), reports };
}

/** Opens a message's sheet by the "⋯" (hover shows it for a mouse). */
async function openMessageSheet(page: import('@playwright/test').Page, msg: import('@playwright/test').Locator) {
	await msg.hover();
	await msg.getByRole('button', { name: 'Message actions' }).click();
	const sheet = page.locator('.message-sheet');
	await expect(sheet).toBeVisible();
	return sheet;
}

/** Ends rows until the game is on `row`. */
async function advanceTo(api: APIRequestContext, tableId: number, row: number) {
	const res = await api.post('/api/dev/advance-row', { data: { game_id: tableId, advance_to: row } });
	expect(res.ok(), `advance-row failed: ${await res.text()}`).toBeTruthy();
}

/** A phone's long-press, with the events a held finger sends in the order a phone sends
 *  them: pointerdown, (the hold), pointerup, pointerout, pointerleave, touchend, and then
 *  the click the browser synthesizes from the tap, which is skipped when touchend was
 *  cancelled. `clickAnyway` sends that click even so: a browser that ignores the cancel. */
async function longPressOn(
	msg: import('@playwright/test').Locator,
	holdMs = 650,
	opts: { clickAnyway?: boolean } = {},
) {
	const box = (await msg.boundingBox())!;
	const at = {
		clientX: box.x + 40,
		clientY: box.y + box.height - 8,
		pointerType: 'touch',
		isPrimary: true,
		bubbles: true,
	};
	await msg.evaluate((el, init) => el.dispatchEvent(new PointerEvent('pointerdown', init)), at);
	await msg.page().clock.runFor(holdMs); // the hold, on the page's clock (LONG_PRESS_MS)
	return msg.evaluate(
		(el, { init, clickAnyway }) => {
			el.dispatchEvent(new PointerEvent('pointerup', init));
			el.dispatchEvent(new PointerEvent('pointerout', init));
			el.dispatchEvent(new PointerEvent('pointerleave', { ...init, bubbles: false }));
			const end = new Event('touchend', { bubbles: true, cancelable: true });
			el.dispatchEvent(end);
			if (!end.defaultPrevented || clickAnyway) {
				el.dispatchEvent(
					new MouseEvent('click', { bubbles: true, cancelable: true, clientX: init.clientX, clientY: init.clientY }),
				);
			}
			return { touchendCancelled: end.defaultPrevented };
		},
		{ init: at, clickAnyway: !!opts.clickAnyway },
	);
}

test('↑ edits your latest message in place; bob sees it with "(edited)"; an older one of this row can be edited too', async ({
	browser,
}) => {
	const tableId = await seedTable(['alice', 'bob']);
	const alice = await chatPage(browser, 'alice', tableId);
	const bob = await chatPage(browser, 'bob', tableId);
	await alice.ctx.request.post(`/api/tables/${tableId}/posts`, { data: { body: 'first words' } });
	await alice.ctx.request.post(`/api/tables/${tableId}/posts`, { data: { body: 'second words' } });
	const box = alice.chat.getByPlaceholder('Write a message…');
	await expect(alice.chat.locator('.message', { hasText: 'second words' })).toBeVisible();

	// ↑ with something typed is the caret's, not an edit.
	await box.click();
	await box.pressSequentially('draft');
	await box.press('ArrowUp');
	await expect(alice.chat.locator('.message.editing')).toHaveCount(0);
	await box.fill('');

	// ↑ in an empty box edits the latest: on the message itself, focused, labelled.
	await box.press('ArrowUp');
	const editing = alice.chat.locator('.message.editing');
	await expect(editing).toBeVisible();
	await expect(editing).toContainText('Editing');
	const field = editing.getByRole('textbox', { name: 'Edit your message' });
	await expect(field).toHaveValue('second words');
	await expect(field).toBeFocused();
	// Escape cancels and leaves the message as it was.
	await field.press('Escape');
	await expect(editing).toHaveCount(0);
	await expect(alice.chat.locator('.message', { hasText: 'second words' })).not.toContainText('(edited)');

	// Edit and save with Enter.
	await box.press('ArrowUp');
	await field.fill('second words, mended');
	await field.press('Enter');
	const mine = alice.chat.locator('.message', { hasText: 'second words, mended' });
	await expect(mine).toContainText('(edited)');
	await expect(editing).toHaveCount(0);
	// Bob sees the new words and the mark, live.
	const theirs = bob.chat.locator('.message', { hasText: 'second words, mended' });
	await expect(theirs).toContainText('(edited)');
	await expect(bob.chat.locator('.message', { hasText: 'first words' })).not.toContainText('(edited)');

	// The older message of this row has the same actions as the latest, Delete last.
	const olderSheet = await openMessageSheet(alice.page, alice.chat.locator('.message', { hasText: 'first words' }));
	await expect(olderSheet).toContainText('Your message');
	await expect(olderSheet.getByRole('button')).toContainText(['Edit', 'Copy text', 'Unread from here', 'Delete']);
	await olderSheet.getByRole('button', { name: 'Edit' }).click();
	await expect(editing.getByRole('textbox', { name: 'Edit your message' })).toHaveValue('first words');
	await field.fill('first words, mended');
	await editing.getByRole('button', { name: 'Save' }).click();
	await expect(editing).toHaveCount(0);
	for (const who of [alice, bob]) {
		await expect(who.chat.locator('.message', { hasText: 'first words, mended' })).toContainText('(edited)');
	}

	// The latest has Edit in its sheet: it opens the same in-place field, and Cancel closes it.
	const latestSheet = await openMessageSheet(alice.page, mine);
	await latestSheet.getByRole('button', { name: 'Edit' }).click();
	await expect(editing).toBeVisible();
	await expect(editing.getByRole('textbox', { name: 'Edit your message' })).toBeFocused();
	await editing.getByRole('button', { name: 'Cancel' }).click();
	await expect(editing).toHaveCount(0);

	// Bob's own message has no Edit on alice's screen, and Copy text copies it.
	const bobsSheet = await openMessageSheet(bob.page, theirs);
	await expect(bobsSheet).not.toContainText('Your message');
	await expect(bobsSheet).toContainText('alice');
	await expect(bobsSheet.getByRole('button', { name: 'Edit' })).toHaveCount(0);
	await bobsSheet.getByRole('button', { name: 'Copy text' }).click();
	expect(await bob.page.evaluate(() => navigator.clipboard.readText())).toBe('second words, mended');

	await alice.ctx.close();
	await bob.ctx.close();
});

test('an edit opened on a message at the foot of the feed is brought whole into view, Save and all', async ({
	browser,
}) => {
	const tableId = await seedTable(['alice', 'bob']);
	const alice = await chatPage(browser, 'alice', tableId);
	const bob = await chatPage(browser, 'bob', tableId);
	const say = async (api: APIRequestContext, body: string) => {
		const res = await api.post(`/api/tables/${tableId}/posts`, { data: { body } });
		expect(res.ok(), await res.text()).toBeTruthy();
	};
	for (let i = 1; i <= 20; i++) await say(bob.ctx.request, `before ${i}`);
	await say(alice.ctx.request, 'mine');
	for (let i = 1; i <= 12; i++) await say(bob.ctx.request, `after ${i}`);
	await expect(alice.chat.getByText('after 12')).toBeVisible();

	// Scrolled so that the edit field will open half below the fold: focus alone moves the feed only
	// as far as the field, leaving Save under it.
	const mine = alice.chat.locator('.message', { hasText: 'mine' });
	await mine.evaluate((el) => {
		const feed = el.closest('.feed')!;
		feed.scrollTop += el.getBoundingClientRect().bottom - feed.getBoundingClientRect().bottom + 24;
	});
	// It must start there, or the check below can pass for nothing: with much more room under it the
	// whole edit fits, and with none the field is wholly hidden, which focus alone centres.
	const room = await mine.evaluate(
		(el) => el.closest('.feed')!.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom,
	);
	expect(room).toBeGreaterThan(20);
	expect(room).toBeLessThan(28);
	await alice.chat.getByPlaceholder('Write a message…').press('ArrowUp');
	const editing = alice.chat.locator('.message.editing');
	await expect(editing.getByRole('textbox', { name: 'Edit your message' })).toBeFocused();
	await expect(editing.getByRole('button', { name: 'Save' })).toBeInViewport({ ratio: 0.9 });

	await alice.ctx.close();
	await bob.ctx.close();
});

test('a long-press opens the sheet, and does not also toggle the time; a tap still does', async ({ browser }) => {
	const tableId = await seedTable(['alice', 'bob']);
	const alice = await chatPage(browser, 'alice', tableId, { clock: true });
	const bobCtx = await browser.newContext({ baseURL: E2E });
	await devLogin(bobCtx.request, 'bob');
	await bobCtx.request.post(`/api/tables/${tableId}/posts`, { data: { body: 'from bob' } });
	const msg = alice.chat.locator('.message', { hasText: 'from bob' });
	await expect(msg).toBeVisible();

	// A tap toggles the time.
	await msg.dispatchEvent('click');
	await expect(msg).toHaveClass(/show-time/);
	await msg.dispatchEvent('click');
	await expect(msg).not.toHaveClass(/show-time/);

	// A held press opens the sheet; the tap that ends it must not toggle the time.
	// (The held press cancels its own touchend, which is what stops the browser's click.)
	expect((await longPressOn(msg)).touchendCancelled).toBe(true);
	const sheet = alice.page.locator('.message-sheet');
	await expect(sheet).toBeVisible();
	await expect(sheet).toContainText('bob');
	await expect(sheet).toContainText('from bob');
	await expect(msg).not.toHaveClass(/show-time/);
	await alice.page.keyboard.press('Escape');
	await expect(sheet).toHaveCount(0);

	// The same when the browser sends the tap's click even though touchend was cancelled,
	// and after a pointerleave: the swallow must outlive both, until that click.
	await longPressOn(msg, 650, { clickAnyway: true });
	await expect(sheet).toBeVisible();
	await expect(msg).not.toHaveClass(/show-time/);
	await alice.page.keyboard.press('Escape');
	await expect(sheet).toHaveCount(0);

	// A press that is lifted early is a tap, and opens nothing.
	await longPressOn(msg, 150);
	// Past the hold's own length: a timer the lift left running would open the sheet now.
	await alice.page.clock.runFor(650);
	await afterTwoFrames(alice.page);
	await expect(sheet).toHaveCount(0);

	// A long-press whose closing tap never comes (a context menu took it) must not eat the
	// next real tap on that message.
	const b = (await msg.boundingBox())!;
	const at = { clientX: b.x + 40, clientY: b.y + 10, pointerType: 'touch', isPrimary: true, bubbles: true };
	await msg.evaluate((el, init) => el.dispatchEvent(new PointerEvent('pointerdown', init)), at);
	await alice.page.clock.runFor(650);
	await msg.evaluate((el, init) => el.dispatchEvent(new PointerEvent('pointerup', init)), at);
	await expect(sheet).toBeVisible();
	await alice.page.keyboard.press('Escape');
	await alice.page.clock.runFor(600); // past the 400ms after which the swallowed tap is forgotten
	const shownBefore = await msg.evaluate((el) => el.classList.contains('show-time'));
	await msg.dispatchEvent('click');
	await expect(msg).toHaveClass(shownBefore ? /^(?!.*show-time)/ : /show-time/);

	await alice.ctx.close();
	await bobCtx.close();
});

test('Unread from here puts the divider and the Chat dot back at that message, and the reading does not undo it', async ({
	browser,
}) => {
	const tableId = await seedTable(['alice', 'bob']);
	const bobCtx = await browser.newContext({ baseURL: E2E });
	await devLogin(bobCtx.request, 'bob');
	for (const w of ['one', 'two', 'three']) {
		await bobCtx.request.post(`/api/tables/${tableId}/posts`, { data: { body: `bob says ${w}` } });
	}
	const alice = await chatPage(browser, 'alice', tableId, { clock: true });
	const read = async () =>
		((await (await alice.ctx.request.get(`/api/tables/${tableId}/posts`)).json()) as { last_read_post_id: number })
			.last_read_post_id;
	const posts = (await (await alice.ctx.request.get(`/api/tables/${tableId}/posts`)).json()) as {
		posts: { id: number; body: string }[];
	};
	const two = posts.posts.find((p) => p.body === 'bob says two')!;
	const newest = posts.posts[posts.posts.length - 1].id;

	// Alice reads to the bottom: the marker reaches the newest post.
	await expect.poll(read, { timeout: 15_000 }).toBe(newest);
	await expect(alice.chat.locator('[data-feed-unread-divider]')).toHaveCount(1); // frozen where she arrived

	// Unread from here on the middle one: the marker is the post before it, and "2 new" starts at it.
	const sheet = await openMessageSheet(alice.page, alice.chat.locator('.message', { hasText: 'bob says two' }));
	await sheet.getByRole('button', { name: 'Unread from here' }).click();
	await expect(sheet).toHaveCount(0);
	await expect.poll(read).toBe(two.id - 1);
	const divider = alice.chat.locator('[data-feed-unread-divider]');
	await expect(divider).toContainText('2 new');
	// The divider sits just above "two": the one after it in the feed.
	const nextAfter = divider.locator('xpath=following::*[contains(@class,"message")][1]');
	await expect(nextAfter).toContainText('bob says two');

	// The feed's own reading does not push it forward again while she sits there, even
	// as another message arrives at the bottom she is looking at.
	await bobCtx.request.post(`/api/tables/${tableId}/posts`, { data: { body: 'bob says four' } });
	await expect(alice.chat.locator('.message', { hasText: 'bob says four' })).toBeVisible();
	const reportsBefore = alice.reports();
	await letReadReportsFire(alice.page);
	expect(alice.reports() - reportsBefore, 'a report was sent while the hold was on').toBe(0);
	expect(await read()).toBe(two.id - 1);

	// Leaving for Play keeps the Chat tab's dot lit.
	await openPane(alice.page, 'Play');
	await expect(alice.page.locator('.pane-tab[data-pane="chat"] .corner-mark[data-tone="new"]')).toBeVisible();

	await alice.ctx.close();
	await bobCtx.close();
});

/** A long message: several lines at 375px, so a few of them make the feed overflow. */
const tall = (label: string, words = 60) =>
	`${label} ${'lorem ipsum dolor sit amet '.repeat(Math.ceil(words / 5))}`.trim();

/** A table where bob has posted three tall messages, and alice has read to the bottom and
 *  then chosen "Unread from here" on the newest one (so the feed stays at the bottom, where
 *  the app follows new posts). Returns what the specs below need. */
async function rewoundAtBottom(browser: import('@playwright/test').Browser) {
	const tableId = await seedTable(['alice', 'bob']);
	const bobCtx = await browser.newContext({ baseURL: E2E });
	await devLogin(bobCtx.request, 'bob');
	for (const w of ['one', 'two', 'three']) {
		await bobCtx.request.post(`/api/tables/${tableId}/posts`, { data: { body: tall(`bob says ${w}`) } });
	}
	const alice = await chatPage(browser, 'alice', tableId, { clock: true });
	const api = alice.ctx.request;
	const read = async () =>
		((await (await api.get(`/api/tables/${tableId}/posts`)).json()) as { last_read_post_id: number }).last_read_post_id;
	const all = (await (await api.get(`/api/tables/${tableId}/posts`)).json()) as {
		posts: { id: number; body: string }[];
	};
	const three = all.posts.find((p) => p.body.startsWith('bob says three'))!;
	// Three tall unread messages: she lands at the "new" divider, not the bottom, so she scrolls
	// down to read to the end (a reader's scroll, before any rewind).
	const feed = alice.chat.locator('.feed');
	await expect(alice.chat.locator('.message', { hasText: 'bob says three' })).toBeAttached();
	await feed.evaluate((el) => {
		el.scrollTop = el.scrollHeight;
	});
	await expect.poll(read, { timeout: 15_000 }).toBe(all.posts[all.posts.length - 1].id);
	const sheet = await openMessageSheet(alice.page, alice.chat.locator('.message', { hasText: 'bob says three' }));
	await sheet.getByRole('button', { name: 'Unread from here' }).click();
	await expect(sheet).toHaveCount(0);
	await expect.poll(read).toBe(three.id - 1);
	return { tableId, bobCtx, alice, read, feed, held: three.id - 1 };
}

test('new messages arriving do not undo "Unread from here": the feed following them is not the reader scrolling', async ({
	browser,
}) => {
	const { tableId, bobCtx, alice, read, feed, held } = await rewoundAtBottom(browser);
	const top = () => feed.evaluate((el) => el.scrollTop);
	const before = await top();

	// Several arrivals, then one very tall one: each moves the feed (it follows the newest
	// post while the reader sits at the bottom), well past the 120px the reader's own scroll
	// would need to end the hold.
	for (const w of ['four', 'five', 'six']) {
		await bobCtx.request.post(`/api/tables/${tableId}/posts`, { data: { body: tall(`bob says ${w}`) } });
		await expect(alice.chat.locator('.message', { hasText: `bob says ${w}` })).toBeVisible();
	}
	await bobCtx.request.post(`/api/tables/${tableId}/posts`, { data: { body: tall('bob says seven', 400) } });
	await expect(alice.chat.locator('.message', { hasText: 'bob says seven' })).toBeVisible();
	expect(await top()).toBeGreaterThan(before + 300); // the feed did follow them: this is what the check is about

	// Longer than the 2s a report waits, and than a few retries of it.
	const reportsBefore = alice.reports();
	await letReadReportsFire(alice.page, 2 * READ_REPORT_MS);
	expect(alice.reports() - reportsBefore, 'a report was sent while the hold was on').toBe(0);
	expect(await read()).toBe(held);
	await expect(alice.page.locator('[data-feed-unread-divider]')).toContainText('new');

	await alice.ctx.close();
	await bobCtx.close();
});

test('"Unread from here" holds only until the reader scrolls, and the next time they reach the bottom marks it read', async ({
	browser,
}) => {
	const { tableId, bobCtx, alice, read, feed, held } = await rewoundAtBottom(browser);
	await bobCtx.request.post(`/api/tables/${tableId}/posts`, { data: { body: tall('bob says four') } });
	await expect(alice.chat.locator('.message', { hasText: 'bob says four' })).toBeVisible();
	const newest = await (async () => {
		const r = (await (await alice.ctx.request.get(`/api/tables/${tableId}/posts`)).json()) as {
			posts: { id: number }[];
		};
		return r.posts[r.posts.length - 1].id;
	})();

	// A scroll of a few pixels is not reading: the hold stays.
	const box = (await feed.boundingBox())!;
	await alice.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
	// The page's scroll handling is what a read report hangs on, so wait for the scroll event
	// itself (listening before the wheel turns), not for the position to change.
	await feed.evaluate((el) => {
		(window as unknown as { __feedScrolled: Promise<void> }).__feedScrolled = new Promise<void>((done) =>
			el.addEventListener('scroll', () => done(), { once: true }),
		);
	});
	await alice.page.mouse.wheel(0, -60);
	await alice.page.evaluate(() => (window as unknown as { __feedScrolled: Promise<void> }).__feedScrolled);
	const reportsBefore = alice.reports();
	await letReadReportsFire(alice.page);
	expect(alice.reports() - reportsBefore, 'a report was sent after a few pixels of scrolling').toBe(0);
	expect(await read()).toBe(held);

	// The reader scrolls up well past 120px, and back to the bottom: that is reading, and the
	// marker moves on to the newest.
	await alice.page.mouse.wheel(0, -500);
	await expect.poll(() => feed.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeGreaterThan(300);
	await alice.page.mouse.wheel(0, 3000);
	await expect.poll(read, { timeout: 15_000 }).toBe(newest);

	await alice.ctx.close();
	await bobCtx.close();
});

test('"Unread from here" holds until the reader leaves the pane: coming back to the bottom marks it read', async ({
	browser,
}) => {
	const { alice, read, held } = await rewoundAtBottom(browser);
	const reportsBefore = alice.reports();
	await letReadReportsFire(alice.page);
	expect(alice.reports() - reportsBefore, 'a report was sent while she sits there').toBe(0);
	expect(await read()).toBe(held); // still held while she sits there

	// Leave for Play and return: new reading.
	await openPane(alice.page, 'Play');
	await openPane(alice.page, 'Chat');
	await expect.poll(read, { timeout: 15_000 }).toBeGreaterThan(held);

	await alice.ctx.close();
});

test('an edit opened on a message ending in a ping does not open the @ list; ↑ again keeps what was typed; saving no change is a cancel', async ({
	browser,
}) => {
	const reset = await pwRequest.newContext({ baseURL: E2E });
	const seedRes = await reset.post('/api/dev/seed', { data: { phase: 'main_event', players: ['alice', 'bob'] } });
	const { game_id: tableId, players } = await seedRes.json();
	track(tableId);
	await reset.dispose();
	const alice = await chatPage(browser, 'alice', tableId);
	const box = alice.chat.getByRole('textbox', { name: 'Message', exact: true });
	// A message that ends in a ping on bob, so the field opens with the caret right after "@bob".
	await alice.ctx.request.post(`/api/tables/${tableId}/posts`, { data: { body: `over to <@p:${players[1].id}>` } });
	await expect(alice.chat.locator('.message', { hasText: 'over to' })).toBeVisible();

	await box.click();
	await box.press('ArrowUp');
	const field = alice.chat.locator('.message.editing').getByRole('textbox', { name: 'Edit your message' });
	await expect(field).toHaveValue('over to @bob');
	await expect(alice.page.locator('#mention-menu-edit')).toHaveCount(0);

	// Typing, then ↑ in the box (not the field) does not start the same edit over.
	await field.pressSequentially('!');
	await box.focus();
	await box.press('ArrowUp');
	await expect(field).toHaveValue('over to @bob!');

	// Back to the original words and Save: nothing changed, so no "(edited)".
	await field.fill('over to @bob');
	await alice.chat.locator('.message.editing').getByRole('button', { name: 'Save' }).click();
	await expect(alice.chat.locator('.message.editing')).toHaveCount(0);
	await expect(alice.chat.locator('.message', { hasText: 'over to' })).not.toContainText('(edited)');

	await alice.ctx.close();
});

test("editing a peer's Says: the persona stays, the voice may change, the grey frame shows; bob sees a Does", async ({
	browser,
}) => {
	const { tableId, aliceCtx, bobCtx, aliceMC } = await seedPeerScene(browser);
	const alicePage = await aliceCtx.newPage();
	await alicePage.setViewportSize({ width: 375, height: 812 });
	await visitTable(alicePage, tableId);
	await openPane(alicePage, 'Chat');
	const chat = alicePage.locator('[aria-label="Chat"]');
	const box = chat.getByPlaceholder('Write a message…');
	const bobPage = await bobCtx.newPage();
	await bobPage.setViewportSize({ width: 375, height: 812 });
	await visitTable(bobPage, tableId);
	await openPane(bobPage, 'Chat');
	const bobChat = bobPage.locator('[aria-label="Chat"]');

	await speakAs(chat, aliceMC.name);
	await box.click();
	await box.pressSequentially('Well met');
	await box.press('Enter');
	await expect(bobChat.locator('.message', { hasText: 'Well met' })).toContainText('“Well met”');

	// The edit field: the Says / Does toggle and the grey quotes, and no persona picker in it.
	await box.press('ArrowUp');
	const editing = chat.locator('.message.editing');
	await expect(editing).toBeVisible();
	await expect(editing.getByRole('radio', { name: 'Says' })).toHaveAttribute('aria-checked', 'true');
	// The whole edit is on screen, Save included, though it sits at the foot of a short feed.
	await expect(editing.getByRole('button', { name: 'Save' })).toBeInViewport();
	await expect(editing.locator('.ghost-affix').first()).toHaveText('“');
	await expect(editing.getByRole('button', { name: /Speaking as/ })).toHaveCount(0);
	// Switch to Does: the grey frame becomes the peer's name; Save.
	await editing.getByRole('radio', { name: 'Does' }).click();
	await expect(editing.locator('.ghost')).toContainText(`${aliceMC.name} `);
	const field = editing.getByRole('textbox', { name: 'Edit your message' });
	await field.fill('bows low.');
	await editing.getByRole('button', { name: 'Save' }).click();

	const does = bobChat.locator('.message .msg-does', { hasText: 'bows low.' });
	await expect(does).toBeVisible();
	await expect(does).toContainText('(edited)');
	await expect(does.locator('em.asset-name')).toHaveText(aliceMC.name);

	// The persona did not change; the voice did.
	const posts = (await (await aliceCtx.request.get(`/api/tables/${tableId}/posts`)).json()) as {
		posts: { body: string; voice: string | null; speaking_as_asset_id: number | null; edited_at: string | null }[];
	};
	const stored = posts.posts.find((p) => p.body === 'bows low.')!;
	expect(stored.voice).toBe('does');
	expect(stored.speaking_as_asset_id).toBe(aliceMC.id);
	expect(stored.edited_at).not.toBeNull();

	await aliceCtx.close();
	await bobCtx.close();
});

test('the edit field shows a ping as its plain name, and saving turns it back, or drops it when the name is changed', async ({
	browser,
}) => {
	const tableId = await seedTable(['alice', 'bob']);
	const alice = await chatPage(browser, 'alice', tableId);
	const box = alice.chat.getByPlaceholder('Write a message…');
	await box.click();
	await box.pressSequentially('Over to you, @bo');
	await box.press('Enter'); // picks bob
	await box.pressSequentially('now');
	await box.press('Enter');
	// Sent and saved: a line still on its way has no id, and ↑ would not edit it.
	await expect(alice.chat.locator('.message[data-post-id]', { hasText: 'now' })).toBeVisible();
	const stored = async () =>
		(
			(await (await alice.ctx.request.get(`/api/tables/${tableId}/posts`)).json()) as {
				posts: { body: string; mentioned_player_ids: number[] }[];
			}
		).posts.filter((p) => p.body.includes('Over to you') || p.body.includes('Over to'))[0];
	const before = await stored();
	expect(before.body).toMatch(/<@p:\d+>/);
	expect(before.mentioned_player_ids).toHaveLength(1);

	// The field shows the name, not the token; saving with it untouched keeps the ping.
	await box.press('ArrowUp');
	const field = alice.chat.locator('.message.editing').getByRole('textbox', { name: 'Edit your message' });
	await expect(field).toHaveValue('Over to you, @bob now');
	await field.pressSequentially('!');
	await field.press('Enter');
	await expect(alice.chat.locator('.message', { hasText: 'now!' })).toContainText('(edited)');
	const kept = await stored();
	expect(kept.body).toMatch(/^Over to you, <@p:\d+> now!$/);
	expect(kept.mentioned_player_ids).toHaveLength(1);

	// Changing the name makes it plain text: the ping goes.
	await box.press('ArrowUp');
	await field.fill('Over to you, @bobby now!');
	await field.press('Enter');
	await expect(alice.chat.locator('.message', { hasText: '@bobby' })).toBeVisible();
	const dropped = await stored();
	expect(dropped.body).toBe('Over to you, @bobby now!');
	expect(dropped.mentioned_player_ids).toHaveLength(0);

	await alice.ctx.close();
});

test("a failed save keeps the edit field: the row moving on from an older message shows the server's words", async ({
	browser,
}) => {
	const tableId = await seedTable(['alice', 'bob']);
	const alice = await chatPage(browser, 'alice', tableId);
	await alice.ctx.request.post(`/api/tables/${tableId}/posts`, { data: { body: 'the older one' } });
	const box = alice.chat.getByPlaceholder('Write a message…');
	await expect(alice.chat.locator('.message', { hasText: 'the older one' })).toBeVisible();

	await box.press('ArrowUp');
	const editing = alice.chat.locator('.message.editing');
	const field = editing.getByRole('textbox', { name: 'Edit your message' });
	await field.fill('the older one, changed');
	// Another tab of alice's posts, and the row moves on: this one is locked.
	await alice.ctx.request.post(`/api/tables/${tableId}/posts`, { data: { body: 'the newer one' } });
	await advanceTo(alice.ctx.request, tableId, 2);
	expectFailedRequest({ status: 409, path: /\/api\/tables\/\d+\/posts\/\d+$/ });
	await editing.getByRole('button', { name: 'Save' }).click();
	await expect(editing).toContainText('A new row has started, so this message can no longer be changed.');
	await expect(field).toHaveValue('the older one, changed');
	await editing.getByRole('button', { name: 'Cancel' }).click();
	await expect(editing).toHaveCount(0);
	await expect(alice.chat.locator('.message', { hasText: 'the older one' })).not.toContainText('(edited)');

	await alice.ctx.close();
});

test('Delete asks once and leaves a line for everyone; ↑ then edits nothing, and an open edit closes', async ({
	browser,
}) => {
	const tableId = await seedTable(['alice', 'bob']);
	const alice = await chatPage(browser, 'alice', tableId);
	const bob = await chatPage(browser, 'bob', tableId);
	await alice.ctx.request.post(`/api/tables/${tableId}/posts`, { data: { body: 'first words' } });
	const second = await alice.ctx.request.post(`/api/tables/${tableId}/posts`, { data: { body: 'second words' } });
	const { post } = (await second.json()) as { post: { id: number } };
	const mine = alice.chat.locator('.message', { hasText: 'second words' });

	// Cancel goes back to the actions; Delete does it.
	const sheet = await openMessageSheet(alice.page, mine);
	await sheet.getByRole('button', { name: 'Delete' }).click();
	await expect(sheet).toContainText('Delete this message?');
	await expect(sheet.getByRole('button', { name: 'Copy text' })).toHaveCount(0);
	for (const name of ['Delete', 'Cancel']) {
		const box = (await sheet.getByRole('button', { name }).boundingBox())!;
		expect(box.height, `${name} is a 44px target`).toBeGreaterThanOrEqual(44);
	}
	await sheet.getByRole('button', { name: 'Cancel' }).click();
	await sheet.getByRole('button', { name: 'Delete' }).click();
	await sheet.getByRole('button', { name: 'Delete' }).click();
	await expect(sheet).toHaveCount(0);
	for (const who of [alice, bob]) {
		const line = who.chat.locator('.message.msg-deleted');
		await expect(line).toHaveText('alice deleted a message');
		// One line: the name sits beside the words, not above them.
		const name = (await line.locator('.player-name').boundingBox())!;
		expect((await line.boundingBox())!.height, 'the deleted line is one line').toBeLessThan(name.height * 2);
		await expect(who.chat).not.toContainText('second words');
	}
	// The line has no way into a sheet, and a reload draws the same.
	await expect(alice.chat.locator('.msg-deleted').getByRole('button')).toHaveCount(0);
	await reloadTable(bob.page);
	await openPane(bob.page, 'Chat');
	await expect(bob.chat.locator('.msg-deleted')).toHaveText('alice deleted a message');

	// The deleted one is still your newest: ↑ does not reach past it to an older one.
	const box = alice.chat.getByPlaceholder('Write a message…');
	await box.click();
	await box.press('ArrowUp');
	await expect(alice.chat.locator('.message.editing')).toHaveCount(0);

	// Another tab of alice's deletes the message she is editing: the field closes.
	await alice.ctx.request.post(`/api/tables/${tableId}/posts`, { data: { body: 'third words' } });
	await expect(alice.chat.locator('.message', { hasText: 'third words' })).toBeVisible();
	await box.press('ArrowUp');
	const editing = alice.chat.locator('.message.editing');
	await editing.getByRole('textbox', { name: 'Edit your message' }).fill('third words, half changed');
	const id = await newestPostID(alice.ctx.request, tableId);
	expect(id).toBeGreaterThan(post.id);
	const gone = await alice.ctx.request.delete(`/api/tables/${tableId}/posts/${id}`);
	expect(gone.ok()).toBeTruthy();
	await expect(editing).toHaveCount(0);
	await expect(alice.chat.locator('.msg-deleted')).toHaveCount(2);
	await expect(alice.chat).not.toContainText('half changed');

	await alice.ctx.close();
	await bob.ctx.close();
});

test('once the row moves an older message is locked, and the latest can be edited but not deleted', async ({
	browser,
}) => {
	const tableId = await seedTable(['alice', 'bob']);
	const alice = await chatPage(browser, 'alice', tableId);
	await alice.ctx.request.post(`/api/tables/${tableId}/posts`, { data: { body: 'an older line' } });
	await alice.ctx.request.post(`/api/tables/${tableId}/posts`, { data: { body: 'the latest line' } });
	const older = alice.chat.locator('.message', { hasText: 'an older line' });
	const latest = alice.chat.locator('.message', { hasText: 'the latest line' });
	await expect(latest).toBeVisible();

	// Open before the row moves: the question gives way, and Delete goes with it.
	const sheet = await openMessageSheet(alice.page, latest);
	await sheet.getByRole('button', { name: 'Delete' }).click();
	await expect(sheet).toContainText('Delete this message?');
	await advanceTo(alice.ctx.request, tableId, 2);
	await expect(sheet).not.toContainText('Delete this message?');
	await expect(sheet.getByRole('button', { name: 'Delete' })).toHaveCount(0);
	await expect(sheet.getByRole('button', { name: 'Edit' })).toBeVisible();
	await expect(sheet).toContainText('A new row has started, so this message can no longer be deleted.');
	await alice.page.keyboard.press('Escape');

	const locked = await openMessageSheet(alice.page, older);
	await expect(locked.getByRole('button', { name: 'Edit' })).toHaveCount(0);
	await expect(locked.getByRole('button', { name: 'Delete' })).toHaveCount(0);
	await expect(locked).toContainText('A new row has started, so this message can no longer be changed.');

	await alice.ctx.close();
});

test('an open sheet follows its message: an edit shows in it, and a delete closes it', async ({ browser }) => {
	const tableId = await seedTable(['alice', 'bob']);
	const alice = await chatPage(browser, 'alice', tableId);
	const bob = await chatPage(browser, 'bob', tableId);
	const res = await alice.ctx.request.post(`/api/tables/${tableId}/posts`, { data: { body: 'as first written' } });
	const { post } = (await res.json()) as { post: { id: number } };
	const msg = bob.chat.locator('.message', { hasText: 'as first written' });
	const sheet = await openMessageSheet(bob.page, msg);
	await expect(sheet).toContainText('as first written');

	const patch = await alice.ctx.request.patch(`/api/tables/${tableId}/posts/${post.id}`, {
		data: { body: 'as rewritten' },
	});
	expect(patch.ok()).toBeTruthy();
	await expect(sheet).toContainText('as rewritten');
	await expect(sheet).not.toContainText('as first written');

	expect((await alice.ctx.request.delete(`/api/tables/${tableId}/posts/${post.id}`)).ok()).toBeTruthy();
	await expect(sheet).toHaveCount(0);
	await expect(bob.chat.locator('.msg-deleted')).toHaveText('alice deleted a message');

	await alice.ctx.close();
	await bob.ctx.close();
});

// An edit that changes only which name a message points to: the words read the same,
// so each test goes through Save and reads the stored body back from the API.

type StoredPost = {
	id: number;
	body: string;
	voice: string | null;
	edited_at: string | null;
	mentioned_player_ids: number[];
};

/** The stored post whose body is exactly `body` (a log line of the asset's creation holds the name too), once it has been saved. */
async function storedPostWith(api: APIRequestContext, tableId: number, body: string | RegExp): Promise<StoredPost> {
	let found: StoredPost | undefined;
	const matches = (b: string) => (typeof body === 'string' ? b === body : body.test(b));
	await expect
		.poll(async () => {
			const res = await api.get(`/api/tables/${tableId}/posts`);
			const { posts } = (await res.json()) as { posts: StoredPost[] };
			found = posts.find((p) => matches(p.body));
			return found !== undefined;
		})
		.toBe(true);
	return found!;
}

/** The stored post with this id, as it is now. */
async function storedPostByID(api: APIRequestContext, tableId: number, id: number): Promise<StoredPost> {
	const res = await api.get(`/api/tables/${tableId}/posts`);
	const { posts } = (await res.json()) as { posts: StoredPost[] };
	return posts.find((p) => p.id === id)!;
}

/** The message is on the page, not only in the API: ↑ edits what the screen shows, so each spec waits for it. */
async function onScreen(chat: import('@playwright/test').Locator, id: number) {
	await expect(chat.locator(`[data-post-id="${id}"]`).first()).toBeVisible();
}

test('an edit that only picks "#Name" from the list saves, and the message points to the asset', async ({
	browser,
}) => {
	const tableId = await seedTable(['alice', 'bob']);
	const { ctx, chat } = await chatPage(browser, 'alice', tableId);
	const made = await ctx.request.post(`/api/dev/tables/${tableId}/assets`, {
		data: { asset_type: 'holding', name: 'The Mill', marginalia: ['A note.'] },
	});
	expect(made.ok(), `asset: ${await made.text()}`).toBeTruthy();
	const box = chat.getByPlaceholder('Write a message…');
	const menu = chat.locator('.mention-menu');

	// Typed by hand and sent as plain words: Escape shuts the list, so Enter sends them.
	await box.click();
	await box.pressSequentially('#The Mill');
	await box.press('Escape');
	await expect(menu).toHaveCount(0);
	await box.press('Enter');
	const sent = await storedPostWith(ctx.request, tableId, '#The Mill');
	await onScreen(chat, sent.id);
	expect(sent.body).toBe('#The Mill');

	// Edited to the same words, and The Mill picked from the list: the words do not change.
	await box.press('ArrowUp');
	const edit = chat.getByRole('textbox', { name: 'Edit your message' });
	await expect(edit).toHaveValue('#The Mill');
	await edit.press('ControlOrMeta+a');
	await edit.pressSequentially('#The Mi');
	await menu.getByRole('option', { name: 'The Mill', exact: false }).first().click();
	await expect(edit).toHaveValue('#The Mill ');
	await edit.press('Enter');
	await expect(edit).toHaveCount(0);

	await expect.poll(async () => (await storedPostByID(ctx.request, tableId, sent.id)).body).toMatch(/^#<@a:\d+>$/);
	expect((await storedPostByID(ctx.request, tableId, sent.id)).edited_at).not.toBeNull();
	await expect(chat.locator('.message', { hasText: '(edited)' })).toContainText('The Mill');
});

test('an edit that only picks "@name" from the list saves, and pings that player', async ({ browser }) => {
	const tableId = await seedTable(['alice', 'bob']);
	const { ctx, chat } = await chatPage(browser, 'alice', tableId);
	const box = chat.getByPlaceholder('Write a message…');
	const menu = chat.locator('.mention-menu');

	await box.click();
	await box.pressSequentially('hi @bob');
	await box.press('Escape');
	await expect(menu).toHaveCount(0);
	await box.press('Enter');
	const sent = await storedPostWith(ctx.request, tableId, 'hi @bob');
	await onScreen(chat, sent.id);
	expect(sent.mentioned_player_ids).toHaveLength(0);

	await box.press('ArrowUp');
	const edit = chat.getByRole('textbox', { name: 'Edit your message' });
	await expect(edit).toHaveValue('hi @bob');
	await edit.press('ControlOrMeta+a');
	await edit.pressSequentially('hi @bo');
	await menu.getByRole('option', { name: 'bob', exact: false }).first().click();
	await expect(edit).toHaveValue('hi @bob ');
	await edit.press('Enter');
	await expect(edit).toHaveCount(0);

	await expect.poll(async () => (await storedPostByID(ctx.request, tableId, sent.id)).body).toMatch(/^hi <@p:\d+>$/);
	expect((await storedPostByID(ctx.request, tableId, sent.id)).mentioned_player_ids).toHaveLength(1);
});

test('an edit to the other of two assets with one name saves; an untouched one, or one with blanks only, does not', async ({
	browser,
}) => {
	const tableId = await seedTable(['alice', 'bob']);
	const { ctx, page, chat } = await chatPage(browser, 'alice', tableId);
	for (let i = 0; i < 2; i++) {
		const made = await ctx.request.post(`/api/dev/tables/${tableId}/assets`, {
			data: { asset_type: 'holding', name: 'The Mill', marginalia: ['A note.'] },
		});
		expect(made.ok(), `asset: ${await made.text()}`).toBeTruthy();
	}
	const box = chat.getByPlaceholder('Write a message…');
	const menu = chat.locator('.mention-menu');
	const edit = chat.getByRole('textbox', { name: 'Edit your message' });

	// Sent as a pick, so the message names the first of the two.
	await box.click();
	await box.pressSequentially('#The Mi');
	await menu.getByRole('option', { name: 'The Mill', exact: false }).first().click();
	await box.press('Enter');
	const sent = await storedPostWith(ctx.request, tableId, /^#<@a:\d+>$/);
	await onScreen(chat, sent.id);
	const first = sent.body;

	// Untouched, and then with a blank at the end: each closes with no request and no "(edited)".
	let patches = 0;
	page.on('request', (r) => {
		if (r.method() === 'PATCH') patches++;
	});
	await box.press('ArrowUp');
	await expect(edit).toHaveValue('#The Mill');
	await edit.press('Enter');
	await expect(edit).toHaveCount(0);
	await box.focus();
	await box.press('ArrowUp');
	await edit.press('End');
	await edit.pressSequentially(' ');
	await edit.press('Enter');
	await expect(edit).toHaveCount(0);
	expect(patches).toBe(0);
	expect((await storedPostByID(ctx.request, tableId, sent.id)).edited_at).toBeNull();

	// Then the other one: the same words, the other asset picked from the same list.
	await box.focus();
	await box.press('ArrowUp');
	await edit.press('ControlOrMeta+a');
	await edit.pressSequentially('#The Mi');
	await menu.getByRole('option', { name: 'The Mill', exact: false }).nth(1).click();
	await edit.press('Enter');
	await expect(edit).toHaveCount(0);
	await expect.poll(async () => (await storedPostByID(ctx.request, tableId, sent.id)).body).not.toBe(first);
	expect((await storedPostByID(ctx.request, tableId, sent.id)).body).toMatch(/^#<@a:\d+>$/);
	expect(patches).toBe(1);
});

test('a pick kept as an unsaved edit comes back after leaving the table', async ({ browser }) => {
	const tableId = await seedTable(['alice', 'bob']);
	const { ctx, page, chat } = await chatPage(browser, 'alice', tableId);
	const made = await ctx.request.post(`/api/dev/tables/${tableId}/assets`, {
		data: { asset_type: 'holding', name: 'The Mill', marginalia: ['A note.'] },
	});
	expect(made.ok(), `asset: ${await made.text()}`).toBeTruthy();
	const box = chat.getByPlaceholder('Write a message…');
	const menu = chat.locator('.mention-menu');
	const edit = chat.getByRole('textbox', { name: 'Edit your message' });

	await box.click();
	await box.pressSequentially('#The Mill');
	await box.press('Escape');
	await box.press('Enter');
	const sent = await storedPostWith(ctx.request, tableId, '#The Mill');
	await onScreen(chat, sent.id);

	await box.press('ArrowUp');
	await edit.press('ControlOrMeta+a');
	await edit.pressSequentially('#The Mi');
	await menu.getByRole('option', { name: 'The Mill', exact: false }).first().click();
	await expect(edit).toHaveValue('#The Mill ');

	// Left and back: the pick is still there, and Save sends it.
	await reloadTable(page);
	await openPane(page, 'Chat');
	await box.press('ArrowUp');
	await expect(edit).toHaveValue('#The Mill ');
	await edit.press('Enter');
	await expect(edit).toHaveCount(0);
	await expect.poll(async () => (await storedPostByID(ctx.request, tableId, sent.id)).body).toMatch(/^#<@a:\d+>$/);
});

test('Cancel drops a pick kept unsaved: the next edit opens on the plain words', async ({ browser }) => {
	const tableId = await seedTable(['alice', 'bob']);
	const { ctx, chat } = await chatPage(browser, 'alice', tableId);
	const made = await ctx.request.post(`/api/dev/tables/${tableId}/assets`, {
		data: { asset_type: 'holding', name: 'The Mill', marginalia: ['A note.'] },
	});
	expect(made.ok(), `asset: ${await made.text()}`).toBeTruthy();
	const box = chat.getByPlaceholder('Write a message…');
	const menu = chat.locator('.mention-menu');
	const edit = chat.getByRole('textbox', { name: 'Edit your message' });

	// Stored as plain words, so the pick is a change, and the draft keeps it while the edit is open.
	await box.click();
	await box.pressSequentially('#The Mill');
	await box.press('Escape');
	await box.press('Enter');
	const sent = await storedPostWith(ctx.request, tableId, '#The Mill');
	expect(sent.body).toBe('#The Mill');
	await onScreen(chat, sent.id);

	await box.press('ArrowUp');
	await edit.press('ControlOrMeta+a');
	await edit.pressSequentially('#The Mi');
	await menu.getByRole('option', { name: 'The Mill', exact: false }).first().click();
	await expect(edit).toHaveValue('#The Mill ');
	await chat.getByRole('button', { name: 'Cancel' }).click();
	await expect(edit).toHaveCount(0);

	// Opened again: the plain words, with no pick, not the kept one.
	await box.focus();
	await box.press('ArrowUp');
	await expect(edit).toHaveValue('#The Mill');
});

test('retyping a letter of a picked "@name" and back saves nothing: the ping stays', async ({ browser }) => {
	const tableId = await seedTable(['alice', 'bob']);
	const { ctx, page, chat } = await chatPage(browser, 'alice', tableId);
	const box = chat.getByPlaceholder('Write a message…');
	const menu = chat.locator('.mention-menu');
	const edit = chat.getByRole('textbox', { name: 'Edit your message' });

	await box.click();
	await box.pressSequentially('hi @bo');
	await menu.getByRole('option', { name: 'bob', exact: false }).first().click();
	await box.press('Enter');
	const sent = await storedPostWith(ctx.request, tableId, /^hi <@p:\d+>$/);
	await onScreen(chat, sent.id);
	expect(sent.mentioned_player_ids).toHaveLength(1);

	// The field drops the pick when its name is broken; the same letter back brings the words
	// back as they opened, so Save closes the edit with nothing sent.
	let patches = 0;
	page.on('request', (r) => {
		if (r.method() === 'PATCH') patches++;
	});
	await box.press('ArrowUp');
	await expect(edit).toHaveValue('hi @bob');
	await edit.press('Home');
	for (let i = 0; i < 6; i++) await edit.press('ArrowRight');
	await edit.press('Backspace');
	await edit.pressSequentially('o');
	await expect(edit).toHaveValue('hi @bob');
	// Saved by its button, as the other retype specs are.
	await chat.getByRole('button', { name: 'Save' }).click();
	await expect(edit).toHaveCount(0);

	expect(patches).toBe(0);
	const after = await storedPostByID(ctx.request, tableId, sent.id);
	expect(after.body).toBe(sent.body);
	expect(after.mentioned_player_ids).toHaveLength(1);
	expect(after.edited_at).toBeNull();
});

test('retyping a letter of a picked "#Name" and back saves nothing: the link stays', async ({ browser }) => {
	const tableId = await seedTable(['alice', 'bob']);
	const { ctx, page, chat } = await chatPage(browser, 'alice', tableId);
	const made = await ctx.request.post(`/api/dev/tables/${tableId}/assets`, {
		data: { asset_type: 'holding', name: 'The Mill', marginalia: ['A note.'] },
	});
	expect(made.ok(), `asset: ${await made.text()}`).toBeTruthy();
	const box = chat.getByPlaceholder('Write a message…');
	const menu = chat.locator('.mention-menu');
	const edit = chat.getByRole('textbox', { name: 'Edit your message' });

	await box.click();
	await box.pressSequentially('#The Mi');
	await menu.getByRole('option', { name: 'The Mill', exact: false }).first().click();
	await box.press('Enter');
	const sent = await storedPostWith(ctx.request, tableId, /^#<@a:\d+>$/);
	await onScreen(chat, sent.id);

	let patches = 0;
	page.on('request', (r) => {
		if (r.method() === 'PATCH') patches++;
	});
	await box.press('ArrowUp');
	await expect(edit).toHaveValue('#The Mill');
	await edit.press('Home');
	for (let i = 0; i < 8; i++) await edit.press('ArrowRight');
	await edit.press('Backspace');
	await edit.pressSequentially('l');
	await expect(edit).toHaveValue('#The Mill');
	// Saved by its button, as the other retype specs are.
	await chat.getByRole('button', { name: 'Save' }).click();
	await expect(edit).toHaveCount(0);

	expect(patches).toBe(0);
	const after = await storedPostByID(ctx.request, tableId, sent.id);
	expect(after.body).toBe(sent.body);
	expect(after.edited_at).toBeNull();
});

test('a retyped letter of the first of two picked names, the second picked too, saves nothing', async ({ browser }) => {
	const tableId = await seedTable(['alice', 'bob']);
	const { ctx, page, chat } = await chatPage(browser, 'alice', tableId);
	const box = chat.getByPlaceholder('Write a message…');
	const menu = chat.locator('.mention-menu');
	const edit = chat.getByRole('textbox', { name: 'Edit your message' });

	await box.click();
	await box.pressSequentially('hi @bo');
	await menu.getByRole('option', { name: 'bob', exact: false }).first().click();
	await box.pressSequentially('and @bo');
	await menu.getByRole('option', { name: 'bob', exact: false }).first().click();
	await box.press('Enter');
	const sent = await storedPostWith(ctx.request, tableId, /^hi <@p:\d+> and <@p:\d+>$/);
	await onScreen(chat, sent.id);

	let patches = 0;
	page.on('request', (r) => {
		if (r.method() === 'PATCH') patches++;
	});
	await box.press('ArrowUp');
	await expect(edit).toHaveValue('hi @bob and @bob');
	await edit.press('Home');
	for (let i = 0; i < 5; i++) await edit.press('ArrowRight');
	await edit.press('Backspace');
	await edit.pressSequentially('b');
	await expect(edit).toHaveValue('hi @bob and @bob');
	// Saved by its button, as the other retype specs are.
	await chat.getByRole('button', { name: 'Save' }).click();
	await expect(edit).toHaveCount(0);

	expect(patches).toBe(0);
	const after = await storedPostByID(ctx.request, tableId, sent.id);
	expect(after.body).toBe(sent.body);
	expect(after.edited_at).toBeNull();
});

test('a selected letter of a picked name, retyped, saves nothing', async ({ browser }) => {
	const tableId = await seedTable(['alice', 'bob']);
	const { ctx, page, chat } = await chatPage(browser, 'alice', tableId);
	const box = chat.getByPlaceholder('Write a message…');
	const menu = chat.locator('.mention-menu');
	const edit = chat.getByRole('textbox', { name: 'Edit your message' });

	await box.click();
	await box.pressSequentially('hi @bo');
	await menu.getByRole('option', { name: 'bob', exact: false }).first().click();
	await box.press('Enter');
	const sent = await storedPostWith(ctx.request, tableId, /^hi <@p:\d+>$/);
	await onScreen(chat, sent.id);

	let patches = 0;
	page.on('request', (r) => {
		if (r.method() === 'PATCH') patches++;
	});
	await box.press('ArrowUp');
	await expect(edit).toHaveValue('hi @bob');
	await edit.press('Home');
	for (let i = 0; i < 5; i++) await edit.press('ArrowRight');
	await edit.press('Shift+ArrowRight');
	await edit.pressSequentially('o');
	await expect(edit).toHaveValue('hi @bob');
	await chat.getByRole('button', { name: 'Save' }).click();
	await expect(edit).toHaveCount(0);

	expect(patches).toBe(0);
	const after = await storedPostByID(ctx.request, tableId, sent.id);
	expect(after.body).toBe(sent.body);
	expect(after.edited_at).toBeNull();
});

test("a retyped name with a changed voice saves the name as a ping (bob's character)", async ({ browser }) => {
	const { tableId, aliceCtx, bobCtx, aliceMC } = await seedPeerScene(browser);
	const alicePage = await aliceCtx.newPage();
	await alicePage.setViewportSize({ width: 375, height: 812 });
	await visitTable(alicePage, tableId);
	await openPane(alicePage, 'Chat');
	const chat = alicePage.locator('[aria-label="Chat"]');
	const box = chat.getByPlaceholder('Write a message…');
	const menu = chat.locator('.mention-menu');

	await speakAs(chat, aliceMC.name);
	await box.click();
	await box.pressSequentially('Well met @bo');
	await menu.getByRole('option', { name: /^bob/ }).first().click();
	await expect(box).toHaveValue("Well met @bob's main character ");
	await box.press('Enter');
	await expect(box).toHaveValue('');
	const sent = await storedPostWith(aliceCtx.request, tableId, /^Well met <@a:\d+>$/);
	await onScreen(chat, sent.id);

	// A letter of the name retyped, and the voice changed to Does: the save sends the ping too.
	await box.press('ArrowUp');
	const editing = chat.locator('.message.editing');
	const field = editing.getByRole('textbox', { name: 'Edit your message' });
	await expect(field).toHaveValue("Well met @bob's main character");
	// The caret after the "a" of "main": from the end, twelve steps back.
	await field.press('End');
	for (let i = 0; i < 12; i++) await field.press('ArrowLeft');
	await field.press('Backspace');
	await field.pressSequentially('a');
	await editing.getByRole('radio', { name: 'Does' }).click();
	await editing.getByRole('button', { name: 'Save' }).click();
	await expect(editing).toHaveCount(0);

	await expect.poll(async () => (await storedPostByID(aliceCtx.request, tableId, sent.id)).voice).toBe('does');
	const after = await storedPostByID(aliceCtx.request, tableId, sent.id);
	expect(after.body).toBe(sent.body);
	expect(after.mentioned_player_ids).toHaveLength(1);
	expect(after.edited_at).not.toBeNull();

	await aliceCtx.close();
	await bobCtx.close();
});

test('a linked name re-pointed to the other of two same-named assets, one letter selected and typed over inside it, saves the re-point', async ({
	browser,
}) => {
	const tableId = await seedTable(['alice', 'bob']);
	const { ctx, chat } = await chatPage(browser, 'alice', tableId);
	for (let i = 0; i < 2; i++) {
		const made = await ctx.request.post(`/api/dev/tables/${tableId}/assets`, {
			data: { asset_type: 'holding', name: 'The Mill', marginalia: ['A note.'] },
		});
		expect(made.ok(), `asset: ${await made.text()}`).toBeTruthy();
	}
	const box = chat.getByPlaceholder('Write a message…');
	const menu = chat.locator('.mention-menu');
	const edit = chat.getByRole('textbox', { name: 'Edit your message' });

	// Sent as a pick of the first Mill.
	await box.click();
	await box.pressSequentially('#The Mi');
	await menu.getByRole('option', { name: 'The Mill', exact: false }).first().click();
	await box.press('Enter');
	const sent = await storedPostWith(ctx.request, tableId, /^#<@a:\d+>$/);
	await onScreen(chat, sent.id);

	// Re-pointed to the other Mill from the list; then one letter inside the name is selected and typed over.
	await box.press('ArrowUp');
	await edit.press('ControlOrMeta+a');
	await edit.pressSequentially('#The Mi');
	await menu.getByRole('option', { name: 'The Mill', exact: false }).nth(1).click();
	await expect(edit).toHaveValue('#The Mill ');
	await edit.press('Home');
	for (let i = 0; i < 6; i++) await edit.press('ArrowRight');
	await edit.press('Shift+ArrowRight');
	await edit.pressSequentially('i');
	await expect(edit).toHaveValue('#The Mill ');
	// Saved by its button, as the other retype specs are.
	await chat.getByRole('button', { name: 'Save' }).click();
	await expect(edit).toHaveCount(0);

	await expect.poll(async () => (await storedPostByID(ctx.request, tableId, sent.id)).edited_at).not.toBeNull();
	expect((await storedPostByID(ctx.request, tableId, sent.id)).body).not.toBe(sent.body);
});

test("a voice change alone keeps a plain name beside a ping plain: the stored words are sent as they are (bob's character)", async ({
	browser,
}) => {
	const { tableId, aliceCtx, bobCtx, aliceMC } = await seedPeerScene(browser);
	const alicePage = await aliceCtx.newPage();
	await alicePage.setViewportSize({ width: 375, height: 812 });
	await visitTable(alicePage, tableId);
	await openPane(alicePage, 'Chat');
	const chat = alicePage.locator('[aria-label="Chat"]');
	const box = chat.getByPlaceholder('Write a message…');
	const menu = chat.locator('.mention-menu');

	// A ping of bob's character, sent.
	await speakAs(chat, aliceMC.name);
	await box.click();
	await box.pressSequentially('Well met @bo');
	await menu.getByRole('option', { name: /^bob/ }).first().click();
	await box.press('Enter');
	await expect(box).toHaveValue('');
	const sent = await storedPostWith(aliceCtx.request, tableId, /^Well met <@a:\d+>$/);
	await onScreen(chat, sent.id);

	// The same name again, as plain words in the stored body: the box would pick it, so the words go in through the API.
	const plain = `${sent.body} and @bob's main character`;
	const patched = await aliceCtx.request.patch(`/api/tables/${tableId}/posts/${sent.id}`, { data: { body: plain } });
	expect(patched.ok(), `patch: ${await patched.text()}`).toBeTruthy();
	await expect.poll(async () => (await storedPostByID(aliceCtx.request, tableId, sent.id)).body).toBe(plain);
	await expect(chat.locator(`[data-post-id="${sent.id}"]`).first()).toContainText("and @bob's main character");
	const before = await storedPostByID(aliceCtx.request, tableId, sent.id);

	// Only the voice changes, to Does: Save sends the stored body, so the plain name stays plain.
	await box.press('ArrowUp');
	const editing = chat.locator('.message.editing');
	await editing.getByRole('radio', { name: 'Does' }).click();
	await editing.getByRole('button', { name: 'Save' }).click();
	await expect(editing).toHaveCount(0);

	await expect.poll(async () => (await storedPostByID(aliceCtx.request, tableId, sent.id)).voice).toBe('does');
	const after = await storedPostByID(aliceCtx.request, tableId, sent.id);
	expect(after.body).toBe(plain);
	expect(after.mentioned_player_ids).toEqual(before.mentioned_player_ids);
	// The API patch above stamped edited_at, so `before` has one; the Save must stamp it again, later.
	expect(before.edited_at).not.toBeNull();
	expect(Date.parse(after.edited_at as string)).toBeGreaterThan(Date.parse(before.edited_at as string));

	await aliceCtx.close();
	await bobCtx.close();
});
