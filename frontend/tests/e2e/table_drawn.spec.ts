import { test, expect, type Page } from './fixtures';
import { afterTwoFrames, cleanupGameAfterEach, reloadTable, visitTable } from './helpers';
import { closeContextsAfterEach, seedWarGame, warAtCostRow } from './helpers/make_war';
import { playShakeUpToEnd, playerContext, seedGame } from './helpers/endgame';
import { seedPrologueChoosing } from './helpers/prologue_claim';

// `visitTable` (helpers.ts) is what a spec calls instead of `page.goto` before checking that
// something is ABSENT: "no such section" is true of a page that has drawn nothing yet. These
// specs show it holds where it is used and that it waits when it must.
//
// It has to return for every phase and every width a spec opens, or it would time out where the
// table is perfectly fine. And it has to wait for every read the table makes, not only the first
// load: the phase views read more once they mount (the Prologue's tiles, a war's cost form, the
// Shake-Up's leverage), so an absence check straight after a first-load wait still passes for
// nothing. The hold tests below hold each read in turn and show `visitTable` waits for it.

const track = cleanupGameAfterEach();
closeContextsAfterEach();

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

/** An /api read as the spec names it: ids are stars, the query is dropped. */
const readKey = (url: string) => new URL(url).pathname.replace(/\d+/g, '*');
const isApiRead = (method: string, url: string) => method === 'GET' && new URL(url).pathname.startsWith('/api/');
/** The page's own code, loaded on demand (`LazyPlanPanel`): what the helper counts besides the reads. */
const isCodeLoad = (method: string, url: string) => method === 'GET' && new URL(url).pathname.startsWith('/_app/');

/** The reads the table makes when `who` opens it: what a spec's `visitTable` has to wait for. */
async function readsOnOpening(browser: Parameters<typeof playerContext>[0], who: string, gameID: number) {
	const ctx = await playerContext(browser, who);
	const page = await ctx.newPage();
	const keys = new Set<string>();
	page.on('request', (r) => {
		if (isApiRead(r.method(), r.url())) keys.add(readKey(r.url()));
	});
	await visitTable(page, gameID);
	await ctx.close();
	// Not held: the account read (without it nothing draws at all, so holding it proves nothing about the
	// phase), and /laws and /rumors, which a table with laws or rumors reads again for its "seen" markers
	// after a 500ms beat (routes/table/[id]/+page.svelte). A timer starts that read, not a mount, and it
	// only moves a dot, so visitTable (which sees what starts within two frames) leaves it be.
	return [...keys].filter((k) => k !== '/api/accounts/me' && !/\/(laws|rumors)$/.test(k)).sort();
}

/** How many held opens run at once: each is a page of its own on the same table, only reading. Enough
 *  to matter, few enough that a four-CPU runner is not the thing being measured. */
const AT_ONCE = 4;

/**
 * Holds each of the table's reads in turn, and shows `open` (visitTable or reloadTable) has not
 * returned while it is held, and has once it is released. A read that starts on mount is held
 * only after the page asks for it, so the check is made once the hold has caught a request.
 * Each read gets a browser context of its own (held code is cached once it has loaded, so it is
 * asked for once), several at a time.
 */
async function waitsForEachRead(
	browser: Parameters<typeof playerContext>[0],
	who: string,
	gameID: number,
	open: (page: Page, gameID: number) => Promise<void>,
	{ reads, before }: { reads?: string[]; before?: (page: Page, gameID: number) => Promise<void> } = {},
) {
	const held = reads ?? (await readsOnOpening(browser, who, gameID));
	expect(held.length, 'the table makes reads').toBeGreaterThan(0);
	const one = async (key: string) => {
		const ctx = await playerContext(browser, who);
		const page = await ctx.newPage();
		await before?.(page, gameID); // before the hold, so a reload has a table to reload
		let release!: () => void;
		const hold = new Promise<void>((resolve) => (release = resolve));
		let caught = false;
		await page.route(
			(url) => readKey(url.href) === key,
			async (route) => {
				const [method, url] = [route.request().method(), route.request().url()];
				if (!isApiRead(method, url) && !isCodeLoad(method, url)) return route.fallback();
				caught = true;
				await hold;
				await route.fallback();
			},
		);
		let opened = false;
		const opening = open(page, gameID).then(() => (opened = true));
		await expect.poll(() => caught, { message: `${key} was asked for` }).toBe(true);
		await afterTwoFrames(page); // whatever `open` was about to do has had its chance
		expect(opened, `${key} is held: the open has not returned`).toBe(false);
		release();
		await opening;
		await ctx.close();
	};
	const left = [...held];
	await Promise.all(
		Array.from({ length: AT_ONCE }, async () => {
			for (let key = left.shift(); key !== undefined; key = left.shift()) await one(key);
		}),
	);
}

// Each phase's reads, each held by itself. The first-load ones (the game, the plans) are held too: they are
// what the table's "Loading…" waits for. The ones the Prologue, a war and the Shake-Up make on mounting are
// what `visitTable` used to return before.

test('lobby: visitTable waits for each read the table makes', async ({ browser }) => {
	const host = await playerContext(browser, 'alice');
	const { game } = await (await host.request.post('/api/tables')).json();
	track(game.id);
	await waitsForEachRead(browser, 'alice', game.id, visitTable);
});

test('prologue: visitTable waits for each read, mid-round and closing', async ({ browser }) => {
	const choosing = await seedPrologueChoosing(['alice', 'bob', 'carol'], { round: 2, claims: 1 });
	track(choosing.gameID);
	await waitsForEachRead(browser, 'bob', choosing.gameID, visitTable);
	const closing = await seedGame({ phase: 'prologue_closing', players: ['alice', 'bob', 'carol'] });
	track(closing.game_id);
	await waitsForEachRead(browser, 'carol', closing.game_id, visitTable);
});

test('main event: visitTable waits for each read the table makes', async ({ browser }) => {
	const seeded = await seedGame({ phase: 'main_event', players: ['alice', 'bob', 'carol'] });
	track(seeded.game_id);
	await waitsForEachRead(browser, 'alice', seeded.game_id, visitTable);
});

test('a war at its cost row: visitTable waits for the wars and the war-state', async ({ browser }) => {
	const g = await seedWarGame(browser);
	track(g.gameID);
	await warAtCostRow(g);
	const reads = await readsOnOpening(browser, 'bob', g.gameID);
	for (const key of ['/api/tables/*/wars', '/api/plans/*/war-state'])
		expect(reads, `a war's table reads ${key}`).toContain(key);
	await waitsForEachRead(browser, 'bob', g.gameID, visitTable, { reads });
});

// A plan's panel is code the page loads when the plan first draws (`LazyPlanPanel`), so a table can be
// drawn but for the panel itself: "Loading…" in it and no form. The helper counts those loads too. What a
// war's table loads beyond a Main Event table with no war is the war panel's own code.
test("a war at its cost row: visitTable waits for the war panel's own code", async ({ browser }) => {
	const quiet = await seedGame({ phase: 'main_event', players: ['alice', 'bob', 'carol'] });
	track(quiet.game_id);
	const g = await seedWarGame(browser);
	track(g.gameID);
	await warAtCostRow(g);
	const codeOf = async (who: string, gameID: number) => {
		const ctx = await playerContext(browser, who);
		const page = await ctx.newPage();
		const loaded = new Set<string>();
		page.on('request', (r) => {
			if (isCodeLoad(r.method(), r.url())) loaded.add(new URL(r.url()).pathname);
		});
		await visitTable(page, gameID);
		await ctx.close();
		return loaded;
	};
	const withoutWar = await codeOf('bob', quiet.game_id);
	const chunks = [...(await codeOf('bob', g.gameID))].filter((p) => !withoutWar.has(p));
	expect(chunks.length, "a war's table loads code a table without a war does not").toBeGreaterThan(0);
	await waitsForEachRead(browser, 'bob', g.gameID, visitTable, {
		reads: chunks.map((p) => readKey(`http://x${p}`)),
	});
});

test('shake-up: visitTable waits for each read the table makes', async ({ browser }) => {
	const seeded = await seedGame({ phase: 'shake_up', players: ['alice', 'bob', 'carol'] });
	track(seeded.game_id);
	await waitsForEachRead(browser, 'bob', seeded.game_id, visitTable);
});

// A reload is an open like any other: the same holds, through reloadTable.
test('reloadTable waits for each read as well', async ({ browser }) => {
	const choosing = await seedPrologueChoosing(['alice', 'bob', 'carol'], { round: 2, claims: 1 });
	track(choosing.gameID);
	const reads = (await readsOnOpening(browser, 'bob', choosing.gameID)).filter((k) => k.includes('/prologue/'));
	expect(reads.length, 'the Prologue has reads of its own').toBeGreaterThan(0);
	await waitsForEachRead(browser, 'bob', choosing.gameID, (page) => reloadTable(page), {
		reads,
		before: visitTable,
	});
});
