import { test, expect } from './fixtures';
import { afterTwoFrames, cleanupGameAfterEach, visitTable } from './helpers';
import { playShakeUpToEnd, playerContext, seedGame } from './helpers/endgame';
import { seedPrologueChoosing } from './helpers/prologue_claim';

// `visitTable` (helpers.ts) is what a spec calls instead of `page.goto` before checking that
// something is ABSENT: "no such section" is true of a page that has drawn nothing yet. These
// specs show it holds where it is used and that it waits when it must.
//
// The landmark has to exist for every phase and every width a spec opens, or `visitTable` would
// time out where the table is perfectly fine. And it has to be the first load, not anything
// earlier, or an absence check straight after it would still pass for nothing.

const track = cleanupGameAfterEach();

const WIDTHS = [375, 900, 1400]; // phone, two columns, three columns (lib/breakpoints)

/** What each phase draws in its play column, on every page that has loaded. */
const DRAWN = {
	lobby: '.lobby',
	prologue_choosing: '.prologue-view',
	prologue_closing: '.prologue-view',
	main_event: '.step-heading',
	shake_up: '.shake-up',
	ended: '.ended',
} as const;

/** Opens `gameID` as `who` at each width, and checks the phase's own content is already on the
 *  page the moment `visitTable` returns: no waiting, no retry. */
async function drawnAtEveryWidth(
	browser: Parameters<typeof playerContext>[0],
	who: string,
	gameID: number,
	phase: keyof typeof DRAWN,
) {
	const ctx = await playerContext(browser, who);
	const page = await ctx.newPage();
	for (const width of WIDTHS) {
		await page.setViewportSize({ width, height: 812 });
		await visitTable(page, gameID);
		const drawn = await page.locator(DRAWN[phase]).count();
		expect(drawn, `${phase} at ${width}px: its content is there as visitTable returns`).toBeGreaterThan(0);
	}
}

test('lobby: drawn when visitTable returns, at every width', async ({ browser }) => {
	const host = await playerContext(browser, 'alice');
	const { game } = await (await host.request.post('/api/tables')).json();
	track(game.id);
	await drawnAtEveryWidth(browser, 'alice', game.id, 'lobby');
});

test('prologue: drawn when visitTable returns, at every width, mid-round and closing', async ({ browser }) => {
	const choosing = await seedPrologueChoosing(['alice', 'bob', 'carol'], { round: 2, claims: 1 });
	track(choosing.gameID);
	await drawnAtEveryWidth(browser, 'bob', choosing.gameID, 'prologue_choosing');
	const closing = await seedGame({ phase: 'prologue_closing', players: ['alice', 'bob', 'carol'] });
	track(closing.game_id);
	await drawnAtEveryWidth(browser, 'carol', closing.game_id, 'prologue_closing');
});

test('main event: drawn when visitTable returns, at every width, for the actor and a watcher', async ({ browser }) => {
	const seeded = await seedGame({ phase: 'main_event', players: ['alice', 'bob', 'carol'] });
	track(seeded.game_id);
	await drawnAtEveryWidth(browser, 'alice', seeded.game_id, 'main_event');
	await drawnAtEveryWidth(browser, 'carol', seeded.game_id, 'main_event');
});

test('shake-up and ended: drawn when visitTable returns, at every width', async ({ browser }) => {
	const seeded = await seedGame({ phase: 'shake_up', players: ['alice', 'bob', 'carol'] });
	track(seeded.game_id);
	await drawnAtEveryWidth(browser, 'bob', seeded.game_id, 'shake_up');
	const ctxs = Object.fromEntries(
		await Promise.all(['alice', 'bob', 'carol'].map(async (n) => [n, await playerContext(browser, n)] as const)),
	);
	await playShakeUpToEnd((n) => ctxs[n].request, seeded.game_id, seeded.players);
	await drawnAtEveryWidth(browser, 'carol', seeded.game_id, 'ended');
});

// Two reads the page makes at first load, in this order: the game and its players (the player row
// fills), then the plans (the open step's heading draws). Holding either one shows `visitTable` waits
// for it: holding the first shows the player row is a landmark, holding the second shows it is not
// enough alone and that "Loading…" gone is what covers the rest.
for (const [held, why] of [
	['state', 'the game and its players'],
	['plans', 'the plans, after the player row has filled'],
] as const) {
	test(`it waits for the first load: ${why} are held, and an absence check right after it cannot pass early`, async ({
		browser,
	}) => {
		const seeded = await seedGame({ phase: 'main_event', players: ['alice', 'bob', 'carol'] });
		track(seeded.game_id);
		const ctx = await playerContext(browser, 'alice');
		const page = await ctx.newPage();

		let release!: () => void;
		const hold = new Promise<void>((resolve) => (release = resolve));
		await page.route(`**/api/tables/*/${held}`, async (route) => {
			await hold;
			await route.continue();
		});
		let opened = false;
		const opening = visitTable(page, seeded.game_id).then(() => (opened = true));
		await expect(page.locator('.center-message', { hasText: 'Loading…' })).toBeVisible();
		// With only the plans held the player row has filled already, so the row alone proves nothing.
		if (held === 'plans')
			await expect(page.getByRole('navigation', { name: 'Players' }).getByRole('button').first()).toBeVisible();
		await afterTwoFrames(page); // whatever visitTable was about to do has had its chance

		// This is the check that used to pass early: the step's heading is "absent", and it is, because
		// the table has drawn nothing. A plain `goto` would have handed the spec over right here.
		await expect(page.locator('.step-heading')).toHaveCount(0);
		expect(opened, `visitTable has not returned while ${why} are held`).toBe(false);

		release();
		await opening;
		expect(
			await page.locator('.step-heading').count(),
			'the heading is on the page as visitTable returns',
		).toBeGreaterThan(0);
	});
}
