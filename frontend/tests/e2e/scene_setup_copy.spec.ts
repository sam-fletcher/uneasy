import { test, expect, request as pwRequest, type Browser, type BrowserContext } from './fixtures';
import { cleanupGameAfterEach, visitTable } from './helpers';
import { E2E } from './baseUrl';
import { expectFadeSound, shot } from './helpers/fadeAudit';

// Round 16: while the focus player sets a scene, every other player sees a copy of their form, drawn
// AS the focus player (MainEventView's sceneScreenPlayer) from their broadcast draft, grey and inert
// (copyGuard). A watcher's tab must emit no draft and start no scene however its controls are
// poked; the focus player's own tab does emit, so the count below means something. (The markup of
// both screens is compared in phases/sceneSetupCopy.test.ts; this is the browser half.)

const track = cleanupGameAfterEach();
const opened: BrowserContext[] = [];
test.afterEach(async () => {
	for (const c of opened.splice(0)) await c.close().catch(() => {});
});

const DRAFT_EVENT = 'uneasy:scene_setup_draft';

async function seat(browser: Browser, name: string) {
	const ctx = await browser.newContext({ baseURL: E2E, viewport: { width: 375, height: 812 } });
	opened.push(ctx);
	const login = await ctx.request.post(`/api/dev/login?username=${name}`);
	expect(login.ok(), `login ${name}: ${await login.text()}`).toBeTruthy();
	// Count the draft events this tab sends (the app turns each into a WebSocket frame).
	await ctx.addInitScript((ev) => {
		(window as unknown as { __drafts: number }).__drafts = 0;
		window.addEventListener(ev, () => {
			(window as unknown as { __drafts: number }).__drafts++;
		});
	}, DRAFT_EVENT);
	return { ctx, page: await ctx.newPage() };
}

test("a watcher's copy of scene setup mirrors the focus player and never emits a draft or begins a scene", async ({
	browser,
}) => {
	const fixture = await pwRequest.newContext({ baseURL: E2E });
	const res = await fixture.post('/api/dev/seed', {
		data: { phase: 'main_event', players: ['alice', 'bob', 'carol'], current_row: 3 },
	});
	expect(res.ok(), `seed failed: ${await res.text()}`).toBeTruthy();
	const gameID = (await res.json()).game_id as number;
	track(gameID);
	await fixture.dispose();

	const alice = await seat(browser, 'alice');
	const bob = await seat(browser, 'bob');
	await visitTable(alice.page, gameID);
	await visitTable(bob.page, gameID);
	const drafts = (p: typeof alice.page) => p.evaluate(() => (window as unknown as { __drafts: number }).__drafts);

	// alice fills in the form; bob sees it, drawn as hers.
	await alice.page.getByRole('button', { name: 'Days later' }).click();
	await alice.page.getByLabel('Another location').fill('The Orangery');
	await alice.page.getByLabel('The situation').fill('Rain on the glass.');
	const bobPlace = bob.page.getByLabel('Another location');
	await expect(bobPlace).toHaveValue('The Orangery', { timeout: 10_000 });
	await expect(bob.page.getByLabel('The situation')).toHaveValue('Rain on the glass.');
	await expect(bobPlace, "a copy's text box is readonly, so a tap opens no keyboard").toHaveAttribute('readonly', '');
	await expect(bob.page.getByRole('button', { name: 'Days later' })).toHaveAttribute('aria-pressed', 'true');
	await shot(bob.page, 'scene-setup-watcher');
	await shot(alice.page, 'scene-setup-actor');
	await expectFadeSound(bob.page);
	expect(await drafts(alice.page), 'the focus player does emit (so the count below means something)').toBeGreaterThan(
		0,
	);

	// bob pokes every control in the copy. Nothing changes, nothing is sent, no scene begins.
	const scene = '.scene-setup';
	await bob.page.getByRole('button', { name: 'Hours later' }).click({ force: true });
	await bobPlace.click({ force: true });
	await bob.page.keyboard.type('somewhere else', { delay: 5 });
	await bob.page.getByLabel('Another time').click({ force: true });
	await bob.page.keyboard.type('later', { delay: 5 });
	await bob.page.getByLabel('The situation').click({ force: true });
	await bob.page.keyboard.type('and then', { delay: 5 });
	const box = bob.page.locator(scene).getByRole('checkbox').nth(1);
	const before = await box.getAttribute('aria-checked');
	await box.click({ force: true });
	expect(await box.getAttribute('aria-checked'), 'a card in the copy does not toggle').toBe(before);
	await bob.page.getByRole('button', { name: 'Begin Scene' }).click({ force: true });
	await expect(bobPlace).toHaveValue('The Orangery');
	await expect(bob.page.getByLabel('Another time')).toHaveValue('');
	await expect(bob.page.getByLabel('The situation')).toHaveValue('Rain on the glass.');
	await expect(bob.page.getByRole('button', { name: 'Days later' })).toHaveAttribute('aria-pressed', 'true');
	await expect(bob.page.getByRole('button', { name: 'Hours later' })).toHaveAttribute('aria-pressed', 'false');
	expect(await drafts(bob.page), 'a watcher emits no draft').toBe(0);

	// Nothing began: both tabs still show the form, and the server has no scene.
	await expect(alice.page.locator(scene)).toBeVisible();
	await expect(bob.page.locator(scene)).toBeVisible();
	const active = await alice.ctx.request.get(`/api/tables/${gameID}/scenes/active`);
	const body = active.ok() ? await active.json() : null;
	expect(body?.scene ?? null, 'a watcher begins no scene').toBeNull();

	// The help row only reads, so the copy still opens it.
	const help = bob.page.getByRole('button', { name: 'How scenes work' });
	await help.click();
	await expect(help).toHaveAttribute('aria-expanded', 'true');
});
