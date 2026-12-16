import { test, expect, request as pwRequest, type Browser, type Page } from './fixtures';
import { cleanupGameAfterEach, openPane } from './helpers';
import { E2E } from './baseUrl';

// A player whose answer was lost taps again, and the move lands once. A move runs to its end on
// the server when the phone's connection drops, so by the time the player sees the error the
// marginalia, the secret or the post is saved; the second tap carries the same request id
// (SavedText.sendKey) and the server answers with what it saved
// (handler/repeat_tap_integration_test.go). Each form below goes through a lost answer and a
// second tap. The page ignores the live event in these tests (the phone may have missed it), so
// the words on screen after the second tap came from the server's answer.
//
// The answer is lost inside the page: `fetch` reaches the server, the server finishes, and the
// promise then rejects as it does with no network. A cut request would log a console.error the
// fixtures fail on.

const PHONE = { width: 375, height: 900 };
const OFFLINE = 'Could not reach the server — check your connection and try again.';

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

type Switches = { __lose: number; __losePattern: string; __loseAfter: number; __block: string | null };

/** Loses the answer of a POST on request (loseNext), and makes the page deaf to the live events
 *  whose type matches `blind`. Set up before the page loads. */
async function flakyAnswers(page: Page, blind: string) {
	await page.addInitScript((blindTo) => {
		const w = window as unknown as Switches;
		w.__lose = 0;
		w.__losePattern = '';
		w.__loseAfter = 0;
		w.__block = blindTo;
		window.WebSocket = new Proxy(window.WebSocket, {
			construct(target, args: [string | URL, (string | string[])?]) {
				const socket = new target(...args);
				// First listener on the socket, so it runs before the app's own and can stop them.
				socket.addEventListener('message', (ev) => {
					if (w.__block && typeof ev.data === 'string' && new RegExp(w.__block).test(ev.data.slice(0, 120))) {
						ev.stopImmediatePropagation();
					}
				});
				return socket;
			},
		});
		const real = window.fetch.bind(window);
		window.fetch = async (input, init) => {
			const url = input instanceof Request ? input.url : String(input);
			const res = await real(input, init);
			if (w.__lose > 0 && init?.method === 'POST' && new RegExp(w.__losePattern).test(url)) {
				w.__lose--;
				await res.text();
				await new Promise((done) => setTimeout(done, w.__loseAfter));
				throw new TypeError('Failed to fetch');
			}
			return res;
		};
	}, blind);
}

/** `afterMs` is how long the player waits for an answer that never comes. */
const loseNext = (page: Page, pattern: RegExp, afterMs = 0) =>
	page.evaluate(
		([p, wait]) => {
			const w = window as unknown as Switches;
			w.__losePattern = p as string;
			w.__loseAfter = wait as number;
			w.__lose = 1;
		},
		[pattern.source, afterMs],
	);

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
	await page.goto(`/table/${gameID}`);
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
		await page.reload();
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
		await expect(chat.locator('.error-text')).toHaveCount(0);
		await expect(sent).toHaveCount(1);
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

		await loseNext(page, /\/api\/tables\/\d+\/posts$/, 1500);
		await box.fill('the first');
		await box.press('Enter');
		await box.fill('the second, typed while it was out');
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
