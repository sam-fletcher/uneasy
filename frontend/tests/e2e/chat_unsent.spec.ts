import { test, expect, request as pwRequest, type Browser, type Locator, type Page } from './fixtures';
import { cleanupGameAfterEach, openPane, reloadTable, visitTable } from './helpers';
import { playerContext } from './helpers/endgame';
import { playTurnScene } from './helpers/turn_scene';
import { answerNext, dropSockets, flakyAnswers, loseNext, releaseLost } from './helpers/lost_answer';
import { E2E } from './baseUrl';

// Your own chat message, from the tap (DECISIONS): on screen before the server has it, and what
// happens when it is slow, fails or is refused. What each failure proves, two tabs and the
// hour-long visit are in lib/chat/chatOutbox.test.ts; here is what is drawn, at a phone's width.

const track = cleanupGameAfterEach();

const SENDS = /\/api\/tables\/\d+\/posts$/;
const MAYBE = 'No answer from the server, so this may not have been sent.';

type Line = {
	__offline: boolean;
	__dead: boolean;
	__hold: boolean;
	__held: (() => void)[];
};

/** A phone's line, switched from the test. `offline`: the phone says it has no network, so the app
 *  makes no try. `dead`: every send and every read of the chat fails unanswered. `hold`: a send
 *  waits in the page until `release`. All inside the page, so Chrome logs no failed load. Set up
 *  before the page loads. */
async function switchableLine(page: Page) {
	await page.addInitScript(() => {
		const w = window as unknown as Line;
		w.__offline = false;
		w.__dead = false;
		w.__hold = false;
		w.__held = [];
		Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get: () => !w.__offline });
		const real = window.fetch.bind(window);
		window.fetch = async (input, init) => {
			const url = input instanceof Request ? input.url : String(input);
			if (/\/posts(\?|$)/.test(url)) {
				if (w.__dead) throw new TypeError('Failed to fetch');
				if (w.__hold && init?.method === 'POST') {
					await new Promise<void>((go, fail) => {
						w.__held.push(go);
						init.signal?.addEventListener('abort', () => fail(new DOMException('aborted', 'AbortError')));
					});
				}
			}
			return real(input, init);
		};
	});
}

const flip = (page: Page, over: Partial<Pick<Line, '__offline' | '__dead' | '__hold'>>) =>
	page.evaluate((o) => void Object.assign(window, o), over);
/** Lets every held send go, and holds no more. */
const release = (page: Page) =>
	page.evaluate(() => {
		const w = window as unknown as Line;
		w.__hold = false;
		for (const go of w.__held.splice(0)) go();
	});
const backOnline = async (page: Page) => {
	await flip(page, { __offline: false, __dead: false });
	await page.evaluate(() => void window.dispatchEvent(new Event('online')));
};
/** Runs out the 20 seconds the app tries by itself, on the page's own clock. */
const giveUp = (page: Page) => page.clock.runFor(25_000);

/** alice's phone on the chat of a fresh table, with bob to read what reaches the server. */
async function table(browser: Browser, prepare?: (page: Page, gameID: number) => Promise<void>, seed: object = {}) {
	const reset = await pwRequest.newContext({ baseURL: E2E });
	const data = { phase: 'main_event', players: ['alice', 'bob'], ...seed };
	const seeded = await reset.post('/api/dev/seed', { data });
	const gameID: number = (await seeded.json()).game_id;
	track(gameID);
	await reset.dispose();
	const ctx = await playerContext(browser, 'alice');
	const bob = await playerContext(browser, 'bob');
	const page = await ctx.newPage();
	await switchableLine(page);
	await prepare?.(page, gameID);
	await visitTable(page, gameID);
	await openPane(page, 'Chat');
	const chat = page.locator('aside[data-pane="chat"]');
	const feed = chat.locator('.feed');
	const box = chat.getByPlaceholder('Write a message…');

	/** What the server holds of the players' messages, in order. */
	const onServer = async () => {
		const res = await bob.request.get(`/api/tables/${gameID}/posts`);
		const { posts } = (await res.json()) as { posts: { author_id: number | null; body: string }[] };
		return posts.filter((p) => p.author_id != null).map((p) => p.body);
	};
	/** The same, with who each was spoken as, and how. */
	const onServerAs = async () => {
		const res = await bob.request.get(`/api/tables/${gameID}/posts`);
		const { posts } = (await res.json()) as {
			posts: { author_id: number | null; body: string; speaking_as_asset_id: number | null; voice: string | null }[];
		};
		return posts.filter((p) => p.author_id != null).map((p) => [p.body, p.speaking_as_asset_id, p.voice]);
	};
	const send = async (words: string) => {
		await box.fill(words);
		await box.press('Enter');
		await expect(box).toHaveValue('');
	};
	const close = async () => {
		await ctx.close();
		await bob.close();
	};
	return { gameID, ctx, bob, page, chat, feed, box, onServer, onServerAs, send, close };
}

/** Every message drawn, settled or not, as its words, in order: without the name a later message of
 *  a run carries for a screen reader. */
const words = (feed: Locator) =>
	feed.locator('.message .msg-body').evaluateAll((bodies) =>
		bodies.map((body) => {
			const copy = body.cloneNode(true) as HTMLElement;
			copy.querySelectorAll('.sr-only').forEach((el) => el.remove());
			return copy.textContent!.trim();
		}),
	);
const unsent = (feed: Locator) => feed.locator('.message.unsent');
/** The message with these words, once the server's copy has taken over. */
const settled = (feed: Locator, text: string) => feed.locator('.message[data-post-id]', { hasText: text });
const boxOf = async (at: Locator) => (await at.boundingBox())!;

test('a message is in the feed from the tap, quiet until the server has it, and nothing moves when it does', async ({
	browser,
}) => {
	const { page, chat, feed, box, onServer, send, close } = await table(browser);
	try {
		// One already settled: what ↑ would reach past the ones on their way.
		await send('earlier');
		await expect(settled(feed, 'earlier')).toBeVisible();
		await flip(page, { __hold: true });
		await send('first of two');
		await send('second of two');

		await expect(unsent(feed)).toHaveCount(2);
		expect(await words(feed)).toEqual(['earlier', 'first of two', 'second of two']);
		expect(await onServer()).toEqual(['earlier']);
		const first = unsent(feed).first();
		await expect(first.getByRole('button', { name: 'Message actions' })).toHaveCount(0);
		await first.locator('.msg-body').click();
		await expect(page.getByRole('dialog')).toHaveCount(0);
		await expect(chat.locator('.unsent-row')).toHaveCount(0);

		const quiet = await first.locator('.msg-body').evaluate((el) => getComputedStyle(el).color);
		await expect(chat.locator('.typing')).toHaveText('Sending…', { timeout: 6000 });
		const places = () => Promise.all([1, 2].map((i) => boxOf(feed.locator('.msg-body').nth(i))));
		const before = await places();
		// ↑ would edit your latest message in the list, which is not the latest you sent.
		await box.press('ArrowUp');
		await expect(feed.locator('.msg-edit')).toHaveCount(0);

		await release(page);
		await expect(unsent(feed)).toHaveCount(0);
		await expect(settled(feed, 'second of two')).toBeVisible();
		await expect(chat.locator('.typing')).toHaveText('');
		expect(await words(feed)).toEqual(['earlier', 'first of two', 'second of two']);
		expect(await onServer()).toEqual(['earlier', 'first of two', 'second of two']);
		expect(await places()).toEqual(before);
		const full = await feed
			.locator('.msg-body')
			.nth(1)
			.evaluate((el) => getComputedStyle(el).color);
		expect(full).not.toBe(quiet);
	} finally {
		await close();
	}
});

test('a live message that beats the answer takes the message over, shown once', async ({ browser }) => {
	const { page, feed, send, onServer, close } = await table(browser, (p) => flakyAnswers(p, '^$'));
	try {
		// The server does its work and the answer stays out.
		await loseNext(page, SENDS, true);
		await send('heard before it was answered');
		await expect(settled(feed, 'heard before it was answered')).toBeVisible();
		await expect(unsent(feed)).toHaveCount(0);
		expect(await words(feed)).toEqual(['heard before it was answered']);
		// The lost answer, when it comes, changes nothing.
		await releaseLost(page);
		await send('the next one');
		await expect(settled(feed, 'the next one')).toBeVisible();
		expect(await words(feed)).toEqual(['heard before it was answered', 'the next one']);
		expect(await onServer()).toEqual(['heard before it was answered', 'the next one']);
	} finally {
		await close();
	}
});

test('two that can’t get through share one row, and go first, in order, with the next Send', async ({ browser }) => {
	const { page, chat, feed, box, send, onServer, close } = await table(browser, (p) => p.clock.install());
	try {
		await flip(page, { __offline: true });
		await send('one');
		await send('two');
		await box.fill('new words, not sent yet');
		await expect(chat.locator('.unsent-row')).toHaveCount(0);
		await giveUp(page);

		const row = chat.locator('.unsent-row');
		await expect(row).toHaveCount(1);
		await expect(row).toContainText('2 messages not sent.');
		await expect(row.getByRole('button', { name: 'Send again' })).toBeVisible();
		await expect(box).toHaveValue('new words, not sent yet');
		// Failing takes nothing from the box, its focus included.
		await expect(box).toBeFocused();
		await expect(unsent(feed)).toHaveCount(2);

		// The Chat tab says so from another pane.
		await openPane(page, 'Play');
		const tab = page.getByRole('navigation', { name: 'Panes' }).getByRole('button', { name: 'Chat' });
		const badge = tab.getByRole('img', { name: 'a message may not have been sent' });
		await expect(badge).toBeVisible();
		await openPane(page, 'Chat');
		// From three columns up no tab names the pane: its heading wears the badge.
		await page.setViewportSize({ width: 1280, height: 800 });
		await expect(chat.locator('h2').getByRole('img', { name: 'a message may not have been sent' })).toBeVisible();
		await page.setViewportSize({ width: 375, height: 812 });

		await backOnline(page);
		await box.press('Enter');
		await expect(unsent(feed)).toHaveCount(0);
		await expect(row).toHaveCount(0);
		await expect(badge).toHaveCount(0);
		expect(await onServer()).toEqual(['one', 'two', 'new words, not sent yet']);
		expect(await words(feed)).toEqual(['one', 'two', 'new words, not sent yet']);
	} finally {
		await close();
	}
});

test('a lost answer that can’t be retried may not have been sent, and Send again posts it once', async ({
	browser,
}) => {
	const { page, chat, feed, send, onServer, close } = await table(browser, async (p) => {
		await p.clock.install();
		await flakyAnswers(p, 'scene_post\\.created');
	});
	try {
		await loseNext(page, SENDS, true);
		await send('saved, and nobody said so');
		await expect.poll(onServer).toEqual(['saved, and nobody said so']);
		await flip(page, { __dead: true });
		await releaseLost(page);
		await giveUp(page);

		await expect(chat.locator('.unsent-row')).toContainText(MAYBE);
		await backOnline(page);
		await chat.locator('.unsent-row').getByRole('button', { name: 'Send again' }).click();
		await expect(unsent(feed)).toHaveCount(0);
		await expect(chat.locator('.unsent-row')).toHaveCount(0);
		expect(await words(feed)).toEqual(['saved, and nobody said so']);
		expect(await onServer()).toEqual(['saved, and nobody said so']);
	} finally {
		await close();
	}
});

test('a message that may not have been sent clears by itself when it turns up', async ({ browser }) => {
	const { page, chat, feed, send, onServer, close } = await table(browser, async (p) => {
		await p.clock.install();
		await flakyAnswers(p, 'scene_post\\.created');
	});
	try {
		await loseNext(page, SENDS, true);
		await send('it turns up');
		await expect.poll(onServer).toEqual(['it turns up']);
		await flip(page, { __dead: true });
		await releaseLost(page);
		await giveUp(page);
		await expect(chat.locator('.unsent-row')).toContainText(MAYBE);

		// The socket drops and comes back; the catch-up brings the post with its request id.
		await flip(page, { __dead: false });
		await dropSockets(page);
		await page.clock.runFor(5000);
		await expect(chat.locator('.unsent-row')).toHaveCount(0);
		await expect(unsent(feed)).toHaveCount(0);
		expect(await words(feed)).toEqual(['it turns up']);
		expect(await onServer()).toEqual(['it turns up']);
	} finally {
		await close();
	}
});

test('the sheet of a failed message: what it offers, and Delete asks when it may be saved', async ({ browser }) => {
	const { page, chat, feed, box, send, onServer, close } = await table(browser, (p) => p.clock.install());
	try {
		await flip(page, { __dead: true });
		await send('perhaps');
		await giveUp(page);
		await expect(chat.locator('.unsent-row')).toContainText(MAYBE);

		await unsent(feed).locator('.msg-body').click();
		const sheet = page.getByRole('dialog');
		await expect(sheet.locator('.sheet-title')).toHaveText('Your message · not sent');
		await expect(sheet.locator('.sheet-actions button')).toHaveText([
			'Send again',
			'Put back in the message box',
			'Copy text',
			'Delete',
		]);
		await sheet.getByRole('button', { name: 'Delete' }).click();
		await expect(sheet).toContainText('It may already have reached the table.');
		await sheet.getByRole('button', { name: 'Cancel' }).click();
		await sheet.getByRole('button', { name: 'Put back in the message box' }).click();
		await expect(sheet).toContainText('sending it again after a change will post it twice');
		await sheet.getByRole('button', { name: 'Cancel' }).click();

		// Put back with words already in the box: the unsent first, then a line break, then the new.
		await sheet.getByRole('button', { name: 'Close' }).click();
		await box.fill('and more');
		await unsent(feed).locator('.msg-body').click();
		await sheet.getByRole('button', { name: 'Put back in the message box' }).click();
		await sheet.getByRole('button', { name: 'Put back', exact: true }).click();
		await expect(box).toHaveValue('perhaps\nand more');
		// With a mouse the box takes the focus, ready to type in (a finger would get the keyboard).
		await expect(box).toBeFocused();
		await expect(unsent(feed)).toHaveCount(0);
		await expect(chat.locator('.unsent-row')).toHaveCount(0);

		// Delete of one that surely never left: no question.
		await backOnline(page);
		await flip(page, { __offline: true });
		await box.fill('surely not');
		await box.press('Enter');
		await giveUp(page);
		await expect(chat.locator('.unsent-row')).toContainText('Not sent.');
		await unsent(feed).locator('.msg-body').click();
		await sheet.getByRole('button', { name: 'Delete' }).click();
		await expect(sheet).toHaveCount(0);
		await expect(unsent(feed)).toHaveCount(0);
		await backOnline(page);
		expect(await onServer()).toEqual([]);
	} finally {
		await close();
	}
});

test('a failed message put back above other words keeps the assets named in both', async ({ browser }) => {
	const { gameID, ctx, page, chat, feed, box, onServer, close } = await table(browser, (p) => p.clock.install());
	try {
		const ids: number[] = [];
		for (const name of ['The Mill', 'The Mill at Ravensmoor']) {
			const made = await ctx.request.post(`/api/dev/tables/${gameID}/assets`, {
				data: { asset_type: 'holding', name, marginalia: ['A note.'] },
			});
			ids.push((await made.json()).asset.id);
		}
		const menu = chat.locator('.mention-menu');
		const name = async (typed: string, asset: string) => {
			await box.pressSequentially(typed);
			await menu.getByRole('option', { name: asset }).first().click();
		};
		await name('#ravens', 'The Mill at Ravensmoor');
		await flip(page, { __dead: true });
		await box.press('Enter');
		await giveUp(page);
		await expect(chat.locator('.unsent-row')).toContainText(MAYBE);

		await name('#mill', 'The Mill');
		await unsent(feed).locator('.msg-body').click();
		const sheet = page.getByRole('dialog');
		await sheet.getByRole('button', { name: 'Put back in the message box' }).click();
		await sheet.getByRole('button', { name: 'Put back', exact: true }).click();
		await expect(box).toHaveValue('#The Mill at Ravensmoor\n#The Mill ');

		// Both picks moved with their words: "The Mill" is still settled, so Enter sends.
		await flip(page, { __dead: false });
		await box.press('ControlOrMeta+End');
		await box.press('End');
		await expect(menu).toHaveCount(0);
		await box.press('Enter');
		await expect.poll(onServer).toEqual([`#<@a:${ids[1]}>\n#<@a:${ids[0]}>`]);
	} finally {
		await close();
	}
});

/** A message the server saved and nobody told the page, then put back in the box: the box holds the
 *  words with the id they went under. */
async function putBackSaved(at: Awaited<ReturnType<typeof table>>, text: string, beforePutBack?: () => Promise<void>) {
	const { page, chat, box, send, onServer } = at;
	await loseNext(page, SENDS, true);
	await send(text);
	await expect.poll(onServer).toContain(text);
	await flip(page, { __dead: true });
	await releaseLost(page);
	await giveUp(page);
	await beforePutBack?.();
	await chat.locator('.message.unsent .msg-body').click();
	const sheet = page.getByRole('dialog');
	await sheet.getByRole('button', { name: 'Put back in the message box' }).click();
	await sheet.getByRole('button', { name: 'Put back', exact: true }).click();
	await expect(box).toHaveValue(text);
	await flip(page, { __dead: false });
}

const deafTable = (browser: Browser) =>
	table(browser, async (p) => {
		await p.clock.install();
		await flakyAnswers(p, 'scene_post\\.created');
	});

// The box keeps, with the id, that the server may have these words: though no try is made this
// time, the page still can't say "Not sent.".
test('an uncertain message put back and sent while offline is still only perhaps not sent', async ({ browser }) => {
	const at = await deafTable(browser);
	const { page, chat, box, close } = at;
	try {
		await putBackSaved(at, 'over the wall');
		await flip(page, { __offline: true });
		await box.press('Enter');
		await expect(box).toHaveValue('');
		await giveUp(page);
		await expect(chat.locator('.unsent-row')).toContainText(MAYBE);
	} finally {
		await close();
	}
});

test('a span you folded opens for your own message, and keeps it when the server has it', async ({ browser }) => {
	const at = await table(
		browser,
		async (p, gameID) => {
			const { plans } = (await (await p.request.get(`/api/tables/${gameID}/plans`)).json()) as {
				plans: { id: number }[];
			};
			const resolving = await p.request.post(`/api/plans/${plans[0].id}/resolve`);
			expect(resolving.ok(), await resolving.text()).toBeTruthy();
		},
		{
			current_row: 5,
			plans: [{ preparer_idx: 0, plan_type: 'seek_answers', category: 'knowledge', row: 5, row_order: 0 }],
		},
	);
	const { page, chat, feed, send, close } = at;
	try {
		const header = chat.locator('.plan-header');
		await expect(header).toHaveAttribute('aria-expanded', 'true');
		await header.click();
		await expect(header).toHaveAttribute('aria-expanded', 'false');
		await flip(page, { __hold: true });
		await send('to the ledgers');
		await expect(unsent(feed)).toBeVisible();
		await release(page);
		await expect(settled(feed, 'to the ledgers')).toBeVisible();
		await expect(header).toHaveAttribute('aria-expanded', 'true');

		// The header does nothing while a message is on its way, then or once it has arrived.
		await flip(page, { __hold: true });
		await send('and back');
		await header.click();
		await release(page);
		await expect(settled(feed, 'and back')).toBeVisible();
		await expect(unsent(feed)).toHaveCount(0);
		await expect(header).toHaveAttribute('aria-expanded', 'true');
	} finally {
		await close();
	}
});

test('a message put back whose post has turned up leaves no badge when sent again offline', async ({ browser }) => {
	const at = await deafTable(browser);
	const { page, chat, feed, box, close } = at;
	try {
		await putBackSaved(at, 'over the wall');
		// The catch-up after a dropped socket brings the post itself.
		await dropSockets(page);
		await page.clock.runFor(5000);
		await expect(settled(feed, 'over the wall')).toBeVisible();
		await flip(page, { __offline: true });
		await box.press('Enter');
		await expect(box).toHaveValue('');
		await giveUp(page);
		await expect(chat.locator('.unsent-row')).toHaveCount(0);
		await expect(page.getByRole('img', { name: 'a message may not have been sent' })).toHaveCount(0);
	} finally {
		await close();
	}
});

test('words sent again after the page saw their message deleted are posted', async ({ browser }) => {
	const at = await deafTable(browser);
	const { gameID, page, chat, feed, box, onServer, close } = at;
	try {
		await putBackSaved(at, 'over the wall');
		await deleteNewest(page, gameID);
		await dropSockets(page);
		await page.clock.runFor(5000);
		await expect(chat.locator('.feed')).toContainText('deleted a message');
		await box.press('Enter');
		await expect(box).toHaveValue('');
		await expect.poll(onServer).toContain('over the wall');
		await expect(settled(feed, 'over the wall')).toBeVisible();
	} finally {
		await close();
	}
});

// As two tabs can leave it: refused in one, while the other's try of it was still out.
test('Edit asks first on a refused message that another try may yet save', async ({ browser }) => {
	const { page, chat, send, close } = await table(browser, (p) => p.clock.install());
	try {
		await flip(page, { __offline: true });
		await send('maybe mine');
		await giveUp(page);
		await page.evaluate(() => {
			const key = Object.keys(localStorage).find((k) => k.includes(':game:outbox:'))!;
			const saved = JSON.parse(localStorage.getItem(key)!) as { v: string };
			const refused = { state: 'refused', reason: 'The scene has ended.', maybeSaved: true };
			saved.v = JSON.stringify({ ...JSON.parse(saved.v), ...refused });
			localStorage.setItem(key, JSON.stringify(saved));
		});
		await reloadTable(page);
		await openPane(page, 'Chat');
		const row = chat.locator('.unsent-row');
		await expect(row).toContainText('This may not have been sent. The scene has ended.');
		await row.getByRole('button', { name: 'Edit' }).click();
		await expect(page.getByRole('dialog')).toContainText('sending it again after a change will post it twice');
	} finally {
		await close();
	}
});

/** Deletes the newest post, as another tab of the writer's would. */
async function deleteNewest(page: Page, gameID: number) {
	const { posts } = (await (await page.request.get(`/api/tables/${gameID}/posts`)).json()) as {
		posts: { id: number }[];
	};
	expect((await page.request.delete(`/api/tables/${gameID}/posts/${posts.at(-1)!.id}`)).ok()).toBeTruthy();
}

// Put back and sent unchanged, it is the same request, so it can't post twice. Once that post is
// deleted, the old id must not answer with the empty line and swallow the words.
test('words sent again after their saved message was deleted elsewhere come back, to be posted', async ({
	browser,
}) => {
	const at = await deafTable(browser);
	const { gameID, page, chat, feed, box, onServer, close } = at;
	try {
		await putBackSaved(at, 'over the wall');
		await deleteNewest(page, gameID);
		await box.press('Enter');
		await expect(chat.locator('.error-text')).toHaveText('That message was deleted. Send again to post these words.');
		await expect(box).toHaveValue('over the wall');
		await expect(unsent(feed)).toHaveCount(0);
		await box.press('Enter');
		await expect(box).toHaveValue('');
		await expect.poll(onServer).toContain('over the wall');
	} finally {
		await close();
	}
});

test('words sent again after their saved message was deleted here are posted', async ({ browser }) => {
	const at = await deafTable(browser);
	const { page, feed, box, onServer, close } = at;
	try {
		await putBackSaved(at, 'over the wall');
		// The socket comes back, so this tab has the message and can delete it.
		await dropSockets(page);
		await page.clock.runFor(5000);
		await settled(feed, 'over the wall').locator('.msg-body').hover();
		await settled(feed, 'over the wall').getByRole('button', { name: 'Message actions' }).click();
		const sheet = page.getByRole('dialog');
		await sheet.getByRole('button', { name: 'Delete' }).click();
		await sheet.getByRole('button', { name: 'Delete' }).click();
		await expect(feed.locator('.msg-deleted')).toHaveCount(1);

		await box.press('Enter');
		await expect.poll(onServer).toContain('over the wall');
		await expect(settled(feed, 'over the wall').and(feed.locator(':not(.msg-deleted)'))).toHaveCount(1);
		await expect(box).toHaveValue('');
	} finally {
		await close();
	}
});

test('words sent again after another message was deleted are not posted twice', async ({ browser }) => {
	const at = await deafTable(browser);
	const { gameID, page, feed, box, send, onServer, close } = at;
	try {
		await send('an earlier line');
		await expect(settled(feed, 'an earlier line')).toBeVisible();
		const { posts } = (await (await page.request.get(`/api/tables/${gameID}/posts`)).json()) as {
			posts: { id: number; body: string }[];
		};
		const earlier = posts.find((p) => p.body === 'an earlier line')!;
		await putBackSaved(at, 'over the wall');
		await settled(feed, 'an earlier line').locator('.msg-body').hover();
		await settled(feed, 'an earlier line').getByRole('button', { name: 'Message actions' }).click();
		const sheet = page.getByRole('dialog');
		await sheet.getByRole('button', { name: 'Delete' }).click();
		await sheet.getByRole('button', { name: 'Delete' }).click();
		await expect(feed.locator(`.msg-deleted[data-post-id="${earlier.id}"]`)).toHaveCount(1);

		await box.press('Enter');
		await expect(unsent(feed)).toHaveCount(0);
		expect((await onServer()).filter((body) => body === 'over the wall')).toHaveLength(1);
	} finally {
		await close();
	}
});

/** Starts a scene, so that the box can speak as alice's main character, and returns it. */
async function startScene({ gameID, page }: Awaited<ReturnType<typeof table>>) {
	const scene = await page.request.post(`/api/tables/${gameID}/scenes`, {
		data: { situation: 'A quiet moment.', location_custom: 'The Mill', time_elapsed: 'days', present_peer_ids: [] },
	});
	expect(scene.ok(), await scene.text()).toBeTruthy();
	const { assets } = (await (await page.request.get(`/api/tables/${gameID}/assets`)).json()) as {
		assets: { id: number; name: string; is_main_character: boolean }[];
	};
	await reloadTable(page);
	await openPane(page, 'Chat');
	return assets.find((a) => a.is_main_character && a.name.startsWith('alice'))!;
}

const speaker = (chat: Locator) => chat.getByRole('button', { name: /Speaking as/ });
async function speakAs(chat: Locator, name: string) {
	await speaker(chat).click();
	await chat.locator('.persona-menu').getByRole('option', { name, exact: true }).click();
}

// A key is for the message as it was sent, speaker included: under another speaker it is a new one,
// which the old id would answer with the line already posted.
test('words put back and sent under another speaker are a new message', async ({ browser }) => {
	const at = await deafTable(browser);
	const { page, chat, feed, box, onServerAs, close } = at;
	try {
		const mc = await startScene(at);
		await speakAs(chat, 'alice');
		await putBackSaved(at, 'well met');
		await speakAs(chat, mc.name);
		await box.press('Enter');
		await expect(box).toHaveValue('');
		await expect.poll(onServerAs).toEqual([
			['well met', null, null],
			['well met', mc.id, 'says'],
		]);
		// The one just made is on screen under the character, whatever the page has heard of the first.
		await expect(feed.locator('.message', { hasText: 'well met' }).last()).toContainText(mc.name);
		await flip(page, { __dead: false });
	} finally {
		await close();
	}
});

test('putting back a character’s Does line brings back who was speaking, and how', async ({ browser }) => {
	const at = await table(browser, (p) => p.clock.install());
	const { page, chat, feed, box, onServerAs, close } = at;
	try {
		const mc = await startScene(at);
		await speakAs(chat, mc.name);
		const does = chat.locator('.voice-toggle button', { hasText: 'Does' });
		await does.click();
		await flip(page, { __offline: true });
		await box.fill('shuts the window.');
		await box.press('Enter');
		await giveUp(page);
		await expect(chat.locator('.unsent-row')).toContainText('Not sent.');

		// The box is someone else's by now, and back on Says.
		await chat.locator('.voice-toggle button', { hasText: 'Says' }).click();
		await speakAs(chat, 'alice');
		await unsent(feed).hover();
		await unsent(feed).getByRole('button', { name: 'Message actions' }).click();
		await page.getByRole('dialog').getByRole('button', { name: 'Put back in the message box' }).click();
		await expect(speaker(chat)).toContainText(mc.name);
		await expect(does).toHaveAttribute('aria-checked', 'true');
		await backOnline(page);
		await box.press('Enter');
		await expect.poll(onServerAs).toEqual([['shuts the window.', mc.id, 'does']]);
	} finally {
		await close();
	}
});

// The pick stands for the box, not for words that come back from a message: those keep its speaker.
test('words a deleted message gives back are spoken as that message was', async ({ browser }) => {
	const at = await deafTable(browser);
	const { gameID, page, chat, box, onServerAs, close } = at;
	try {
		const mc = await startScene(at);
		// Sent as the peer the box starts on. Alice then picks herself, and puts the message back.
		await putBackSaved(at, 'over the wall', () => speakAs(chat, 'alice'));
		await deleteNewest(page, gameID);
		await box.press('Enter');
		await expect(box).toHaveValue('over the wall');
		await expect(speaker(chat)).toHaveAccessibleName(`Speaking as ${mc.name}`);
		await box.press('Enter');
		await expect.poll(onServerAs).toContainEqual(['over the wall', mc.id, 'says']);
		// Sent, the box is on her pick again.
		await expect(speaker(chat)).toHaveAccessibleName('Speaking as alice');
	} finally {
		await close();
	}
});

test('Send ends your writing line for the others at once', async ({ browser }) => {
	const { gameID, bob, page, chat, box, close } = await table(browser, (p) => p.clock.install());
	try {
		const bobPage = await bob.newPage();
		await bobPage.clock.install();
		await visitTable(bobPage, gameID);
		await openPane(bobPage, 'Chat');
		const line = bobPage.locator('[data-pane="chat"] .typing');
		await box.pressSequentially('on my way');
		await expect(line).toHaveText('alice is writing…');
		// Neither page's clock moves from here, so no timer can take the line down: only the Send.
		// The post is held, so it isn't the message's arrival either.
		for (const p of [page, bobPage]) await p.clock.pauseAt((await p.evaluate(() => Date.now())) + 100);
		await flip(page, { __hold: true });
		await box.press('Enter');
		await expect(line).toHaveText('');
		await expect(chat.locator('.message.unsent')).toHaveCount(1);
	} finally {
		await close();
	}
});

test('a refused message says why, holds up nothing, and Edit puts it back', async ({ browser }) => {
	const { page, chat, feed, box, send, onServer, close } = await table(browser);
	try {
		const why = 'The scene has ended, so Lady Ysolde can’t speak.';
		await answerNext(page, SENDS, 422, why);
		await send('too late');
		await expect(chat.locator('.unsent-row')).toContainText(`Not sent. ${why}`);
		await send('this one goes');
		await expect(settled(feed, 'this one goes')).toBeVisible();
		// The one that settled is above the failed one.
		expect(await words(feed)).toEqual(['this one goes', 'too late']);
		expect(await onServer()).toEqual(['this one goes']);

		await unsent(feed).locator('.msg-body').click();
		await expect(page.getByRole('dialog').locator('.sheet-actions button')).toHaveText([
			'Put back in the message box',
			'Copy text',
			'Delete',
		]);
		await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();

		await chat.locator('.unsent-row').getByRole('button', { name: 'Edit' }).click();
		await expect(box).toHaveValue('too late');
		await expect(unsent(feed)).toHaveCount(0);
		await expect(chat.locator('.unsent-row')).toHaveCount(0);
	} finally {
		await close();
	}
});

test('after a reload an unsent message waits for its own Send again, and new ones go past it', async ({ browser }) => {
	const { page, chat, feed, send, onServer, close } = await table(browser, (p) => p.clock.install());
	try {
		await flip(page, { __offline: true });
		await send('from before the reload');
		await giveUp(page);
		await expect(chat.locator('.unsent-row')).toContainText('Not sent.');

		await reloadTable(page);
		await openPane(page, 'Chat');
		await expect(unsent(feed)).toHaveCount(1);
		await expect(chat.locator('.unsent-row')).toContainText('Not sent.');

		await send('typed afterwards');
		await expect(settled(feed, 'typed afterwards')).toBeVisible();
		expect(await onServer()).toEqual(['typed afterwards']);
		expect(await words(feed)).toEqual(['typed afterwards', 'from before the reload']);

		await chat.locator('.unsent-row').getByRole('button', { name: 'Send again' }).click();
		await expect(unsent(feed)).toHaveCount(0);
		expect(await onServer()).toEqual(['typed afterwards', 'from before the reload']);
		expect(await words(feed)).toEqual(['typed afterwards', 'from before the reload']);
	} finally {
		await close();
	}
});

/** Puts alice in a history window: a scene far behind a long chat she has read. */
async function readingHistory({ gameID, bob, page, chat }: Awaited<ReturnType<typeof table>>) {
	await playTurnScene(page.request, gameID);
	for (let i = 0; i < 110; i++) {
		const res = await bob.request.post(`/api/tables/${gameID}/posts`, { data: { body: `old-${i}` } });
		expect(res.ok()).toBeTruthy();
	}
	const { posts } = (await (await page.request.get(`/api/tables/${gameID}/posts`)).json()) as {
		posts: { id: number }[];
	};
	await page.request.put(`/api/tables/${gameID}/read-marker`, { data: { last_read_post_id: posts.at(-1)!.id } });
	await reloadTable(page);
	await openPane(page, 'Public Record');
	await page
		.locator('[data-pane="record"]')
		.getByRole('button', { name: /^Scene by alice/ })
		.click();
	await expect(chat.locator('.return-to-now')).toBeVisible();
}

test('a send from a history window while offline shows above the box, and lands once', async ({ browser }) => {
	const at = await table(browser, (p) => p.clock.install());
	const { page, chat, feed, send, onServer, close } = at;
	try {
		await readingHistory(at);
		const returnToNow = chat.locator('.return-to-now');

		await flip(page, { __offline: true, __dead: true });
		await send('sent from long ago');
		const above = chat.locator('.above-box');
		await expect(above.locator('.message.unsent')).toContainText('sent from long ago');
		await expect(feed.locator('.message.unsent')).toHaveCount(0);
		await giveUp(page);
		await expect(above.locator('.unsent-row')).toContainText('Not sent.');

		// It goes while the history window is still up: the server's copy takes over where it stands.
		await backOnline(page);
		await above.getByRole('button', { name: 'Send again' }).click();
		await expect.poll(async () => (await onServer()).at(-1)).toBe('sent from long ago');
		await expect(returnToNow).toHaveCount(0);
		await expect(above).toHaveCount(0);
		await expect(settled(feed, 'sent from long ago')).toHaveCount(1);
	} finally {
		await close();
	}
});

test('in a history window, the live message takes over above the box and the message stays on screen', async ({
	browser,
}) => {
	const at = await table(browser, (p) => flakyAnswers(p, '^$'));
	const { page, chat, send, close } = at;
	try {
		await readingHistory(at);
		// Return to now can't load, so the history window stays up.
		await page.route(/\/api\/tables\/\d+\/posts$/, async (route) => {
			if (route.request().method() === 'GET') return new Promise<void>(() => {});
			return route.continue();
		});

		await loseNext(page, SENDS, true);
		await send('heard from a history window');
		const above = chat.locator('.above-box .message');
		await expect(above.and(chat.locator('[data-post-id]'))).toContainText('heard from a history window');
		await expect(above).toHaveCount(1);
		await releaseLost(page);
	} finally {
		await close();
	}
});

test('the writing line names the others and never you', async ({ browser }) => {
	const { gameID, bob, chat, box, close } = await table(browser);
	try {
		const bobPage = await bob.newPage();
		await visitTable(bobPage, gameID);
		await openPane(bobPage, 'Chat');
		await box.pressSequentially('typing');
		await expect(bobPage.locator('[data-pane="chat"] .typing')).toHaveText('alice is writing…');
		// The server tells alice's own page too, before it tells bob's.
		await bobPage.locator('[data-pane="chat"]').getByPlaceholder('Write a message…').pressSequentially('me too');
		await expect(chat.locator('.typing')).toHaveText('bob is writing…');
	} finally {
		await close();
	}
});
