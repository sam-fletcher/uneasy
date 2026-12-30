import { test, expect, request as pwRequest, type APIRequestContext, type Browser } from './fixtures';
import { cleanupGameAfterEach, openPane, visitTable } from './helpers';
import { claimTurns, openPrologue } from './helpers/prologue_claim';
import { E2E } from './baseUrl';

// What the chat is holding for you (an edit, an open list, a fold, an open claim) stays while the
// feed changes under it. A render test can't see any of this: each needs a tap and then a change.

const track = cleanupGameAfterEach();
const PHONE = { width: 375, height: 812 };

/** A two-player main event with alice, who holds the focus marker, in a scene. */
async function openSceneTable(browser: Browser) {
	const seed = await pwRequest.newContext({ baseURL: E2E });
	const res = await seed.post('/api/dev/seed', { data: { phase: 'main_event', players: ['alice', 'bob'] } });
	const gameID = (await res.json()).game_id as number;
	track(gameID);
	await seed.dispose();

	const [alice, bob] = await Promise.all(
		['alice', 'bob'].map(async (name) => {
			const ctx = await browser.newContext({ baseURL: E2E, viewport: PHONE });
			expect((await ctx.request.post(`/api/dev/login?username=${name}`)).ok()).toBeTruthy();
			return ctx;
		}),
	);
	const scene = await alice.request.post(`/api/tables/${gameID}/scenes`, {
		data: { situation: 'A quiet moment.', location_custom: 'The Mill', time_elapsed: 'days', present_peer_ids: [] },
	});
	expect(scene.status(), await scene.text()).toBe(201);
	return { gameID, alice, bob };
}

async function say(api: APIRequestContext, gameID: number, body: string) {
	const res = await api.post(`/api/tables/${gameID}/posts`, { data: { body } });
	expect(res.ok(), await res.text()).toBeTruthy();
}

test('a message being edited keeps its words while posts arrive and its scene is folded and opened again', async ({
	browser,
}) => {
	const { gameID, alice, bob } = await openSceneTable(browser);
	await say(alice.request, gameID, 'the first draft');
	const ended = await alice.request.post(`/api/tables/${gameID}/end-scene`, { data: { record_line: 'It ends.' } });
	expect(ended.ok(), await ended.text()).toBeTruthy();

	const page = await alice.newPage();
	await visitTable(page, gameID);
	await openPane(page, 'Chat');
	const chat = page.locator('[aria-label="Chat"]');
	const header = chat.locator('.scene-header');
	await expect(header).toBeEnabled();
	if ((await header.getAttribute('aria-expanded')) === 'false') await header.click();
	await expect(chat.getByText('the first draft')).toBeVisible();

	await chat.getByRole('textbox', { name: 'Message' }).press('ArrowUp');
	const field = chat.getByRole('textbox', { name: 'Edit your message' });
	await field.fill('the second draft');

	await say(bob.request, gameID, 'bob chimes in');
	await expect(chat.getByText('bob chimes in')).toBeVisible();
	await expect(field).toHaveValue('the second draft');
	await expect(header).toHaveAttribute('aria-expanded', 'true');

	// Folded, the message and its field are not drawn at all; the edit is still in hand.
	await header.click();
	await expect(field).toHaveCount(0);
	await say(bob.request, gameID, 'and again');
	await expect(chat.getByText('and again')).toBeVisible();
	await expect(header).toHaveAttribute('aria-expanded', 'false');
	await header.click();
	await expect(field).toHaveValue('the second draft');
	await expect(chat.getByRole('button', { name: 'Save' })).toBeEnabled();

	await alice.close();
	await bob.close();
});

test('the open "Speaking as" list, and words half written, stay as posts arrive', async ({ browser }) => {
	const { gameID, alice, bob } = await openSceneTable(browser);
	const page = await alice.newPage();
	await visitTable(page, gameID);
	await openPane(page, 'Chat');
	const chat = page.locator('[aria-label="Chat"]');
	const box = chat.getByRole('textbox', { name: 'Message' });
	await box.fill('half a thought');
	await chat.getByRole('button', { name: /Speaking as/ }).click();
	const list = chat.getByRole('listbox');
	await expect(list).toBeVisible();

	await say(bob.request, gameID, 'bob chimes in');
	await expect(chat.getByText('bob chimes in')).toBeVisible();
	await expect(list).toBeVisible();
	await expect(box).toHaveValue('half a thought');

	await alice.close();
	await bob.close();
});

test('an opened Prologue claim stays open as the next claim arrives', async ({ browser }) => {
	const { gameID, seats } = await openPrologue(browser, track, PHONE);
	await claimTurns(gameID, seats, 1);
	const page = seats.alice.page;
	await visitTable(page, gameID);
	await openPane(page, 'Chat');
	const rows = page.locator('[aria-label="Chat"] .claim-row');
	await expect(rows).toHaveCount(1);
	await rows.first().click();
	await expect(rows.first()).toHaveAttribute('aria-expanded', 'true');

	await claimTurns(gameID, seats, 1);
	await expect(rows).toHaveCount(2);
	await expect(rows.first()).toHaveAttribute('aria-expanded', 'true');
	await expect(rows.nth(1)).toHaveAttribute('aria-expanded', 'false');
});
