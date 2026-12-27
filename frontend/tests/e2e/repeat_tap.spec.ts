import { test, expect, request as pwRequest, type Browser, type Locator, type Page } from './fixtures';
import { cleanupGameAfterEach, deleteGame, openPane, reloadTable, visitTable } from './helpers';
import { playTurnScene } from './helpers/turn_scene';
import { dropSockets, flakyAnswers, loseNext, OFFLINE, relayNext, releaseLost } from './helpers/lost_answer';
import { E2E } from './baseUrl';

// A player whose answer was lost taps again, and the move lands once. A move runs to its end on
// the server when the phone's connection drops, so by the time the player sees the error the
// marginalia, the secret or the post is saved; the second tap carries the same request id
// (SavedText.sendKey) and the server answers with what it saved
// (handler/repeat_tap_integration_test.go). Each form below goes through a lost answer and a
// second tap. The page ignores the live event in these tests (the phone may have missed it), so
// the words on screen after the second tap came from the server's answer.
//
// How an answer is lost: helpers/lost_answer.ts.

const PHONE = { width: 375, height: 900 };

const track = cleanupGameAfterEach();

interface Seeded {
	game_id: number;
	players: { id: number; display_name: string }[];
}

async function seed(players: string[]): Promise<Seeded> {
	const fixture = await pwRequest.newContext({ baseURL: E2E });
	const res = await fixture.post('/api/dev/seed', { data: { phase: 'main_event', current_row: 3, players } });
	expect(res.ok(), 'seed failed').toBeTruthy();
	const game = (await res.json()) as Seeded;
	await fixture.dispose();
	track(game.game_id);
	return game;
}

/** The Idempotency-Key of each POST to `pattern` the page sends, across reloads. */
function recordKeys(page: Page, pattern: RegExp): (string | undefined)[] {
	const keys: (string | undefined)[] = [];
	page.on('request', (req) => {
		if (req.method() === 'POST' && pattern.test(req.url())) keys.push(req.headers()['idempotency-key']);
	});
	return keys;
}

async function playerPage(browser: Browser, name: string, gameID: number, blind: string) {
	const ctx = await browser.newContext({ baseURL: E2E, viewport: PHONE });
	await ctx.request.post(`/api/dev/login?username=${name}`);
	const page = await ctx.newPage();
	await flakyAnswers(page, blind);
	await visitTable(page, gameID);
	return { ctx, page };
}

/** Opens your own retinue and its first card, as secret_revise.spec.ts does. */
async function openFirstCard(page: Page, name: string) {
	await page.getByRole('button', { name: new RegExp(`^View ${name}'s retinue`) }).click();
	const sheet = page.getByRole('dialog');
	await expect(sheet.locator('.sheet-title')).toBeVisible();
	const card = sheet.locator('.asset-item').first();
	const header = card.locator('button.header');
	if ((await header.getAttribute('aria-expanded')) !== 'true') await header.click();
	return card;
}

async function marginaliaOnFirstAsset(page: Page, gameID: number, owner: number): Promise<string[]> {
	const res = await page.request.get(`/api/tables/${gameID}/assets`);
	const assets = ((await res.json()) as { assets: { owner_id: number; marginalia: { text: string }[] }[] }).assets;
	return assets.filter((a) => a.owner_id === owner).flatMap((a) => a.marginalia.map((m) => m.text));
}

test('a marginalia whose answer was lost lands once when the player taps Save again', async ({ browser }) => {
	const g = await seed(['rt_alice', 'rt_bob']);
	const alice = g.players.find((p) => p.display_name === 'rt_alice')!.id;
	const { ctx, page } = await playerPage(browser, 'rt_alice', g.game_id, 'marginalia\\.added');
	const keys = recordKeys(page, /\/api\/assets\/\d+\/marginalia$/);
	try {
		const card = await openFirstCard(page, 'rt_alice');
		await card.getByRole('button', { name: 'Add a marginalia' }).click();
		await card.locator('textarea').fill('A scar from the siege');

		await loseNext(page, /\/api\/assets\/\d+\/marginalia$/);
		await card.getByRole('button', { name: 'Save' }).click();
		await expect(card.getByText(OFFLINE)).toBeVisible();
		// It did land (the answer was what was lost), and the page has not heard.
		await expect.poll(() => marginaliaOnFirstAsset(page, g.game_id, alice)).toContain('A scar from the siege');
		await expect(card.getByText('A scar from the siege')).toHaveCount(0); // not on the card: the page missed the event
		await expect(card.locator('textarea')).toHaveValue('A scar from the siege');

		await card.getByRole('button', { name: 'Save' }).click();

		await expect(card.locator('textarea')).toHaveCount(0);
		await expect(card.getByText(OFFLINE)).toHaveCount(0);
		await expect(card.getByText('A scar from the siege')).toHaveCount(1);
		const all = await marginaliaOnFirstAsset(page, g.game_id, alice);
		expect(
			all.filter((t) => t === 'A scar from the siege'),
			'saved once',
		).toHaveLength(1);
		expect(keys).toHaveLength(2);
		expect(keys[0]).toBeTruthy();
		expect(keys[1], 'the second tap is the same request').toBe(keys[0]);

		// The same words on purpose, afterwards, are a new request and land.
		await card.getByRole('button', { name: 'Add a marginalia' }).click();
		await card.locator('textarea').fill('A scar from the siege');
		await card.getByRole('button', { name: 'Save' }).click();
		await expect(card.locator('textarea')).toHaveCount(0);
		await expect(card.getByText('A scar from the siege')).toHaveCount(2);
		expect(keys[2]).toBeTruthy();
		expect(keys[2], 'a new request').not.toBe(keys[0]);
	} finally {
		await ctx.close();
	}
});

test('a marginalia whose answer was lost is the same request after a reload, and not after an edit', async ({
	browser,
}) => {
	const g = await seed(['rt_cara', 'rt_dan']);
	const cara = g.players.find((p) => p.display_name === 'rt_cara')!.id;
	const { ctx, page } = await playerPage(browser, 'rt_cara', g.game_id, 'marginalia\\.added');
	const keys = recordKeys(page, /\/api\/assets\/\d+\/marginalia$/);
	try {
		let card = await openFirstCard(page, 'rt_cara');
		await card.getByRole('button', { name: 'Add a marginalia' }).click();
		await card.locator('textarea').fill('A debt to the harbourmaster');
		await loseNext(page, /\/api\/assets\/\d+\/marginalia$/);
		await card.getByRole('button', { name: 'Save' }).click();
		await expect(card.getByText(OFFLINE)).toBeVisible();

		// The phone reloads the page: the words come back with the request id they were sent under.
		await reloadTable(page);
		card = await openFirstCard(page, 'rt_cara');
		await card.getByRole('button', { name: 'Add a marginalia' }).click();
		await expect(card.locator('textarea')).toHaveValue('A debt to the harbourmaster');
		await card.getByRole('button', { name: 'Save' }).click();
		await expect(card.getByText('A debt to the harbourmaster')).toHaveCount(1);
		expect(keys[1], 'the same request after a reload').toBe(keys[0]);

		// An edit makes it a new draft: delete a word and put it back, and the key is new.
		await card.getByRole('button', { name: 'Add a marginalia' }).click();
		await card.locator('textarea').fill('Another debt');
		await loseNext(page, /\/api\/assets\/\d+\/marginalia$/);
		await card.getByRole('button', { name: 'Save' }).click();
		await expect(card.getByText(OFFLINE)).toBeVisible();
		await card.locator('textarea').fill('Another deb');
		await card.locator('textarea').fill('Another debt');
		await card.getByRole('button', { name: 'Save' }).click();
		await expect(card.locator('textarea')).toHaveCount(0);
		expect(keys[3], 'edited, even to the same words').not.toBe(keys[2]);
		const saved = await marginaliaOnFirstAsset(page, g.game_id, cara);
		expect(
			saved.filter((t) => t === 'Another debt'),
			'so it landed again, as the player meant',
		).toHaveLength(2);
	} finally {
		await ctx.close();
	}
});

test('a secret whose answer was lost lands once when the player taps Save again', async ({ browser }) => {
	const g = await seed(['rt_eve', 'rt_fay']);
	const { ctx, page } = await playerPage(browser, 'rt_eve', g.game_id, 'secret\\.created');
	const keys = recordKeys(page, /\/api\/assets\/\d+\/secrets$/);
	try {
		const card = await openFirstCard(page, 'rt_eve');
		await card.getByRole('button', { name: 'Write a secret' }).click();
		await card.getByPlaceholder('What is this asset helping you hide?').fill('The ledger is forged.');

		await loseNext(page, /\/api\/assets\/\d+\/secrets$/);
		await card.getByRole('button', { name: 'Save' }).click();
		await expect(card.getByText(OFFLINE)).toBeVisible();

		await card.getByRole('button', { name: 'Save' }).click();

		await expect(card.getByPlaceholder('What is this asset helping you hide?')).toHaveCount(0);
		await expect(card.getByText(OFFLINE)).toHaveCount(0);
		await expect(card.getByRole('button', { name: /The ledger is forged\./ })).toHaveCount(1);
		const res = await page.request.get(`/api/tables/${g.game_id}/secrets/visible`);
		const secrets = ((await res.json()) as { secrets: { text: string }[] }).secrets;
		expect(
			secrets.filter((s) => s.text === 'The ledger is forged.'),
			'written once',
		).toHaveLength(1);
		expect(keys).toHaveLength(2);
		expect(keys[1], 'the second tap is the same request').toBe(keys[0]);
	} finally {
		await ctx.close();
	}
});

test('a chat post whose answer was lost lands once when the player sends again, and not when they mean it twice', async ({
	browser,
}) => {
	const g = await seed(['rt_gus', 'rt_hal']);
	const { ctx, page } = await playerPage(browser, 'rt_gus', g.game_id, 'scene_post\\.created');
	const keys = recordKeys(page, /\/api\/tables\/\d+\/posts$/);
	try {
		await openPane(page, 'Chat');
		const chat = page.locator('[aria-label="Chat"]');
		const box = chat.getByPlaceholder('Write a message…');
		const sent = chat.locator('.message', { hasText: 'ha ha' });

		await loseNext(page, /\/api\/tables\/\d+\/posts$/);
		await box.fill('ha ha');
		await box.press('Enter');
		await expect(chat.locator('.error-text')).toContainText(OFFLINE);
		await expect(box).toHaveValue('ha ha'); // the words come back for the retry

		await box.press('Enter');

		await expect(box).toHaveValue('');
		// The message first: the box and the error line are cleared as the send goes out.
		await expect(sent).toHaveCount(1);
		await expect(chat.locator('.error-text')).toHaveCount(0);
		const feed = await (await page.request.get(`/api/tables/${g.game_id}/posts`)).json();
		expect(
			(feed.posts as { body: string }[]).filter((p) => p.body === 'ha ha'),
			'posted once',
		).toHaveLength(1);
		expect(keys).toHaveLength(2);
		expect(keys[1], 'the second send is the same request').toBe(keys[0]);

		// The same words again, on purpose: the first one went through, so this is a new message.
		await box.fill('ha ha');
		await box.press('Enter');
		await expect(sent).toHaveCount(2);
		expect(keys[2], 'a new request').not.toBe(keys[0]);
	} finally {
		await ctx.close();
	}
});

test('a chat message typed while a lost send is out has a request of its own', async ({ browser }) => {
	const g = await seed(['rt_ivy', 'rt_jon']);
	const { ctx, page } = await playerPage(browser, 'rt_ivy', g.game_id, 'scene_post\\.created');
	const keys = recordKeys(page, /\/api\/tables\/\d+\/posts$/);
	try {
		await openPane(page, 'Chat');
		const chat = page.locator('[aria-label="Chat"]');
		const box = chat.getByPlaceholder('Write a message…');

		await loseNext(page, /\/api\/tables\/\d+\/posts$/, true);
		await box.fill('the first');
		await box.press('Enter');
		await box.fill('the second, typed while it was out');
		await releaseLost(page);
		await expect(chat.locator('.error-text')).toContainText('Unsent message: the first');
		await box.press('Enter');
		await expect(box).toHaveValue('');

		await expect.poll(() => keys.length).toBe(2);
		expect(keys[1], 'not the first message’s request').not.toBe(keys[0]);
		await expect
			.poll(async () => {
				const feed = await (await page.request.get(`/api/tables/${g.game_id}/posts`)).json();
				return (feed.posts as { body: string }[]).map((p) => p.body);
			})
			.toEqual(expect.arrayContaining(['the first', 'the second, typed while it was out']));
	} finally {
		await ctx.close();
	}
});

test('a post another player made while the socket was down is not lost when your own answer comes first', async ({
	browser,
}) => {
	const g = await seed(['rt_kim', 'rt_leo']);
	const { ctx, page } = await playerPage(browser, 'rt_kim', g.game_id, 'scene_post\\.created');
	// Leo posts while Kim's phone hears nothing of the table.
	const leo = await browser.newContext({ baseURL: E2E });
	try {
		await leo.request.post('/api/dev/login?username=rt_leo');
		await openPane(page, 'Chat');
		const chat = page.locator('[aria-label="Chat"]');
		const box = chat.getByPlaceholder('Write a message…');
		const res = await leo.request.post(`/api/tables/${g.game_id}/posts`, { data: { body: 'while you were away' } });
		expect(res.ok()).toBeTruthy();

		await box.fill('and then mine');
		await box.press('Enter');

		// Kim's own words are on screen from the answer, with no read of the feed behind them. Leo's post never
		// reached her phone, and nothing has told her of it yet.
		const lines = chat.locator('.message');
		await expect(lines.filter({ hasText: 'and then mine' })).toHaveCount(1);

		// The socket comes back and the catch-up reads from her newest post on: Leo's is not skipped (her own was
		// never put in the list, which would have had the catch-up ask after it), and each is on screen once, in
		// the order they were made.
		await dropSockets(page);
		await expect(lines.filter({ hasText: 'while you were away' })).toHaveCount(1);
		await expect(lines.filter({ hasText: 'and then mine' })).toHaveCount(1);
		const order = await lines.allInnerTexts();
		expect(order.findIndex((t) => t.includes('while you were away'))).toBeLessThan(
			order.findIndex((t) => t.includes('and then mine')),
		);
	} finally {
		await leo.close();
		await ctx.close();
	}
});

test('a message sent again after the player changed who speaks is a new message, not the old one answered', async ({
	browser,
}) => {
	const fixture = await pwRequest.newContext({ baseURL: E2E });
	const seeded = await fixture.post('/api/dev/seed', {
		data: { phase: 'main_event', current_row: 3, players: ['rt_max', 'rt_nia', 'rt_oz'] },
	});
	const g = (await seeded.json()) as Seeded;
	track(g.game_id);
	await fixture.dispose();
	const { ctx, page } = await playerPage(browser, 'rt_max', g.game_id, 'scene_post\\.created');
	const keys = recordKeys(page, /\/api\/tables\/\d+\/posts$/);
	try {
		// A scene (the focus player's own main character is in it), so the box can speak as a character.
		const max = g.players.find((p) => p.display_name === 'rt_max')!.id;
		const assets = (
			(await (await ctx.request.get(`/api/tables/${g.game_id}/assets`)).json()) as {
				assets: { id: number; name: string; owner_id: number; is_main_character: boolean }[];
			}
		).assets;
		const mc = assets.find((a) => a.owner_id === max && a.is_main_character)!;
		const scene = await ctx.request.post(`/api/tables/${g.game_id}/scenes`, {
			data: {
				situation: 'A quiet moment.',
				location_custom: 'The Mill',
				time_elapsed: 'days',
				present_peer_ids: [],
			},
		});
		expect(scene.ok(), await scene.text()).toBeTruthy();
		await reloadTable(page);
		await openPane(page, 'Chat');
		const chat = page.locator('[aria-label="Chat"]');
		const box = chat.getByPlaceholder('Write a message…');

		// As yourself: it lands, and the answer is lost.
		await loseNext(page, /\/api\/tables\/\d+\/posts$/);
		await box.fill('well met');
		await box.press('Enter');
		await expect(chat.locator('.error-text')).toContainText(OFFLINE);

		// Now speak as the character, and send the same words again.
		await chat.getByRole('button', { name: /Speaking as/ }).click();
		await chat.locator('.persona-menu').getByRole('option', { name: mc.name }).click();
		await expect(box).toHaveValue('well met');
		await box.press('Enter');

		// Its answer draws it: the error line is cleared as the send goes out.
		await expect(chat.locator('.message', { hasText: 'well met' }).last()).toContainText(mc.name);
		await expect(chat.locator('.error-text')).toHaveCount(0);
		await expect.poll(() => keys.length).toBe(2);
		expect(keys[1], 'a different message: a different request').not.toBe(keys[0]);
		await expect
			.poll(async () => {
				const feed = await (await ctx.request.get(`/api/tables/${g.game_id}/posts`)).json();
				return (feed.posts as { body: string; speaking_as_asset_id: number | null }[])
					.filter((p) => p.body === 'well met')
					.map((p) => p.speaking_as_asset_id)
					.sort();
			})
			.toEqual([null, mc.id].sort());
		// The one the player just made is on screen under the character.
		await expect(chat.locator('.message', { hasText: 'well met' }).last()).toContainText(mc.name);
	} finally {
		await ctx.close();
	}
});

/** A phone on the profile page as a new account: feedback's hourly allowance is the account's,
 *  and a new table is the account's too. */
async function profilePage(browser: Browser, prefix: string) {
	const ctx = await browser.newContext({ baseURL: E2E, viewport: PHONE });
	await ctx.request.post(`/api/dev/login?username=${prefix}_${Date.now().toString(36)}`);
	const page = await ctx.newPage();
	await flakyAnswers(page, 'nothing');
	await page.goto('/profile');
	return { ctx, page };
}

test('feedback whose answer was lost is sent once, and a changed one is a new message', async ({ browser }) => {
	const { ctx, page } = await profilePage(browser, 'rt_fb');
	const keys = recordKeys(page, /\/api\/feedback$/);
	const statuses: number[] = [];
	page.on('response', (res) => {
		if (res.url().endsWith('/api/feedback')) statuses.push(res.status());
	});
	try {
		await page.getByRole('button', { name: 'Send feedback' }).click();
		const sheet = page.getByRole('dialog');
		const send = sheet.getByRole('button', { name: 'Send feedback' });
		await sheet.getByLabel("What's on your mind?").fill('The dice are stuck.');

		await loseNext(page, /\/api\/feedback$/);
		await send.click();
		await expect(sheet.getByText(OFFLINE)).toBeVisible();
		// Adding how to be reached makes it a new message: the first one has no way to reply.
		await sheet.getByLabel('How to reach you (optional)').fill('me@example.test');
		await loseNext(page, /\/api\/feedback$/);
		await send.click();
		await expect(sheet.getByText(OFFLINE)).toBeVisible();
		await send.click();
		await expect(sheet.getByText('Thanks')).toBeVisible();

		expect(keys).toHaveLength(3);
		expect(keys[1], 'a changed message').not.toBe(keys[0]);
		expect(keys[2], 'the second tap is the same request').toBe(keys[1]);
		// 200, not 201: the server answered with what it had saved.
		expect(statuses).toEqual([201, 201, 200]);
	} finally {
		await ctx.close();
	}
});

test('a new table whose answer was lost is one table, and a deliberate second one is another', async ({ browser }) => {
	const { ctx, page } = await profilePage(browser, 'rt_nt');
	const keys = recordKeys(page, /\/api\/tables$/);
	const myTables = async () =>
		((await (await ctx.request.get('/api/accounts/me/tables')).json()) as { tables: { game_id: number }[] }).tables.map(
			(t) => t.game_id,
		);
	const create = page.getByRole('button', { name: 'Create a new table' });
	const made: number[] = [];
	try {
		await loseNext(page, /\/api\/tables$/);
		await create.click();
		await expect(page.getByText(OFFLINE)).toBeVisible();
		await create.click();
		await expect(page).toHaveURL(/\/table\/\d+$/);
		made.push(...(await myTables()));
		expect(made, 'one table').toHaveLength(1);
		expect(page.url(), 'and the page went to it').toContain(`/table/${made[0]}`);
		expect(keys[1], 'the second tap is the same request').toBe(keys[0]);

		await page.goto('/profile');
		await create.click();
		await expect(page).toHaveURL(/\/table\/\d+$/);
		made.splice(0, made.length, ...(await myTables()));
		expect(made, 'a second one, on purpose').toHaveLength(2);
		expect(keys[2]).not.toBe(keys[0]);

		// Deleted between the taps: the server says it is gone, and the page lets the key go, so the
		// next tap makes a table.
		await page.goto('/profile');
		const before = await myTables();
		await loseNext(page, /\/api\/tables$/);
		await create.click();
		await expect(page.getByText(OFFLINE)).toBeVisible();
		const gone = (await myTables()).find((id) => !before.includes(id))!;
		await deleteGame(ctx.request, gone, { pagesOpen: false });
		await relayNext(page, /\/api\/tables$/);
		await create.click();
		await expect(page.getByText('That table has since been deleted.')).toBeVisible();
		await create.click();
		await expect(page).toHaveURL(/\/table\/\d+$/);
		expect(await myTables()).toHaveLength(3);
		expect(keys.at(-1), 'a new request').not.toBe(keys.at(-2));
		made.splice(0, made.length, ...(await myTables()));
	} finally {
		for (const id of made) await deleteGame(ctx.request, id);
		await ctx.close();
	}
});

// A reader who has moved on is not moved by a send of their own. The send's answer is drawn as a copy
// beside the feed's list (lib/chatFeed `holdOwnPost`, ADR-010), so no read of the feed is made for it; the
// catch-up after a reconnect is the only read, and it must leave a reader where they are. (The tests here
// held a read that a send used to make, and now make no read at all: they say so, and prove the same for
// the reader by holding the reconnect's read instead.)

/** A turn scene and 40 posts from a second player, opened as the first with the chat open; the live
 *  event for posts is ignored, so the player's own send has to be read in. */
async function tableToScrollIn(browser: Browser, names: [string, string]) {
	const g = await seed(names);
	const ctx = await browser.newContext({ baseURL: E2E, viewport: PHONE });
	await ctx.request.post(`/api/dev/login?username=${names[0]}`);
	await playTurnScene(ctx.request, g.game_id);
	const other = await browser.newContext({ baseURL: E2E });
	await other.request.post(`/api/dev/login?username=${names[1]}`);
	for (let i = 0; i < 40; i++) {
		const res = await other.request.post(`/api/tables/${g.game_id}/posts`, { data: { body: `filler-${i}` } });
		expect(res.ok()).toBeTruthy();
	}
	await other.close();
	const page = await ctx.newPage();
	await flakyAnswers(page, 'scene_post\\.created');
	await visitTable(page, g.game_id);
	await openPane(page, 'Chat');
	const chat = page.locator('[data-pane="chat"]');
	await expect(chat.locator('.feed').getByText('filler-39')).toBeVisible();
	return { ctx, page, chat, feed: chat.locator('.feed'), game: g };
}

/** Keeps back the reads that catch the feed up (a reconnect's, which ask `after` a post), until
 *  `release()`. A send makes none: `count()` says how many have been asked for. */
async function holdCatchUpReads(page: Page) {
	const held: (() => Promise<void>)[] = [];
	await page.route(/\/api\/tables\/\d+\/posts\?.*after/, async (route) => {
		held.push(() => route.continue());
	});
	return {
		count: () => held.length,
		release: async () => {
			for (const go of held.splice(0)) await go();
		},
	};
}

const scrollTopOf = (feed: Locator) => feed.evaluate((el) => Math.round(el.scrollTop));

/** The feed's scroll position once a smooth scroll has stopped (the same for 20 frames). */
const settledScrollTop = (feed: Locator) =>
	feed.evaluate(
		(el) =>
			new Promise<number>((done) => {
				let last = -1;
				let still = 0;
				const frame = () => {
					if (el.scrollTop === last) {
						if (++still >= 20) return done(Math.round(el.scrollTop));
					} else {
						still = 0;
						last = el.scrollTop;
					}
					requestAnimationFrame(frame);
				};
				frame();
			}),
	);

test('a send makes no read of the feed, and a reconnect’s read that answers late leaves a reader who scrolled up where they are', async ({
	browser,
}) => {
	const { ctx, page, chat, feed } = await tableToScrollIn(browser, ['rt_pat', 'rt_quin']);
	try {
		const reads = await holdCatchUpReads(page);
		const box = chat.getByPlaceholder('Write a message…');
		await box.fill('mine, sent while the page hears nothing');
		await box.press('Enter');
		// The words are on screen from the answer, with no read of the feed behind them.
		await expect(feed.getByText('mine, sent while the page hears nothing')).toHaveCount(1);
		expect(reads.count(), 'the send asked for no catch-up').toBe(0);

		// The player scrolls up to read.
		await feed.evaluate((el) => {
			el.scrollTop = 300;
			el.dispatchEvent(new Event('scroll'));
		});
		await expect.poll(() => scrollTopOf(feed)).toBe(300);

		// The socket comes back and catches the feed up; the read answers late.
		await dropSockets(page);
		await expect.poll(() => reads.count()).toBe(1);
		await reads.release();

		await expect(feed.getByText('mine, sent while the page hears nothing')).toHaveCount(1);
		expect(await scrollTopOf(feed), 'still where they were reading').toBe(300);
	} finally {
		await ctx.close();
	}
});

test('a reconnect’s read that answers late leaves a jump to a scene from the Public Record where it landed', async ({
	browser,
}) => {
	const { ctx, page, chat, feed } = await tableToScrollIn(browser, ['rt_rae', 'rt_sol']);
	try {
		const reads = await holdCatchUpReads(page);
		const box = chat.getByPlaceholder('Write a message…');
		await box.fill('mine, sent while the page hears nothing');
		await box.press('Enter');
		await expect(feed.getByText('mine, sent while the page hears nothing')).toHaveCount(1);
		expect(reads.count(), 'the send asked for no catch-up').toBe(0);

		// The socket drops and comes back; its read is out. Meanwhile the player jumps to the turn scene
		// from the Public Record. It is in the window (the feed is short), so the feed scrolls to it, far
		// above the foot.
		await dropSockets(page);
		await expect.poll(() => reads.count()).toBe(1);
		await openPane(page, 'Public Record');
		await page
			.locator('[data-pane="record"]')
			.getByRole('button', { name: /^Scene by rt_rae/ })
			.click();
		const scenePost = feed.getByText('The Orangery').first();
		await expect(scenePost).toBeInViewport();
		await expect
			.poll(() => feed.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight))
			.toBeGreaterThan(300);
		const settledAt = await settledScrollTop(feed);

		await reads.release();

		await expect(feed.getByText('mine, sent while the page hears nothing')).toHaveCount(1);
		expect(await settledScrollTop(feed), 'the jump stays where it landed').toBe(settledAt);
		await expect(scenePost).toBeInViewport();
	} finally {
		await ctx.close();
	}
});
