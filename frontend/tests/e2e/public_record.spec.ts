import { test, expect, type Browser, type Page } from './fixtures';
import { cleanupGameAfterEach, openPane, openRecordTab, tableTitle, visitTable, reloadTable } from './helpers';
import { E2E } from './baseUrl';
import { playShakeUpToEnd, playerContext } from './helpers/endgame';
import { expectLanded } from './helpers/feed';
import { holdAnchors, talkPastTheWindow } from './helpers/record';

// What this spec is about comes after a roll, so the roll's sheet is closed as it gets in the way.
test.use({ passRollSheets: true });

// The Public Record pane's contents: the Events list (a line per plan or scene,
// the status word beside it, nothing else to tap) and the Laws and Rumors lists
// (plain entries, the "new" dot, Edit on your own). The pane's frame (tabs,
// chips, the dot on the tab) is table_shell.spec.ts. Everything here is checked
// at a phone's width first.

const PHONE = { width: 375, height: 812 };

const track = cleanupGameAfterEach();

type Seed = Record<string, unknown>;

/** Seeds a table, logs `as` in and opens it at a phone's width. */
async function openTable(browser: Browser, seed: Seed, as = 'alice') {
	const ctx = await browser.newContext({ baseURL: E2E, viewport: PHONE });
	expect((await ctx.request.post(`/api/dev/login?username=${as}`)).ok()).toBeTruthy();
	const res = await ctx.request.post('/api/dev/seed', { data: seed });
	expect(res.ok(), `seed failed: ${await res.text()}`).toBeTruthy();
	const body = await res.json();
	const tableId = body.game_id as number;
	track(tableId);
	const page = await ctx.newPage();
	await visitTable(page, tableId);
	await expect(tableTitle(page)).not.toHaveText('');
	return { ctx, page, tableId, players: body.players as { id: number; display_name: string }[] };
}

const record = (page: Page) => page.getByRole('complementary', { name: 'Public Record' });
/** The lines: the tap rows that open Chat. The heading's "?" is a button too, and is not a line. */
const lines = (page: Page) => record(page).locator('.row-list .tap-row');

async function planID(page: Page, tableId: number, type: string): Promise<number> {
	const res = await page.request.get(`/api/tables/${tableId}/plans`);
	const { plans } = (await res.json()) as { plans: { id: number; plan_type: string }[] };
	return plans.find((p) => p.plan_type === type)!.id;
}

test('Events: a plan is a 44px line that opens Chat; a row number and an empty row are inert', async ({ browser }) => {
	const { ctx, page } = await openTable(browser, {
		phase: 'main_event',
		players: ['alice', 'bob'],
		current_row: 3,
		plans: [
			{ preparer_idx: 0, plan_type: 'spread_rumors', category: 'knowledge', row: 2, row_order: 0 },
			{ preparer_idx: 1, plan_type: 'exchange_courtiers', category: 'esteem', row: 5, row_order: 0 },
		],
	});
	await openPane(page, 'Public Record');

	// One line per plan, and nothing else in the list opens Chat.
	await expect(lines(page)).toHaveCount(2);
	for (const line of await lines(page).all()) {
		const box = await line.boundingBox();
		expect(box!.height).toBeGreaterThanOrEqual(44);
		// The arrow says it opens somewhere else; there is no caret.
		await expect(line.locator('[data-kind="arrow"]')).toHaveCount(1);
	}
	await expect(lines(page).first()).toHaveAccessibleName(/^Spread Rumors by alice\. Open in Chat$/);

	// Both plans are still to come, so neither says anything.
	await expect(record(page).locator('.status-word')).toHaveCount(0);

	// The current row wears the bar and a deep gold number; its neighbours don't.
	const current = record(page).locator('.record-row[data-state="current"]');
	await expect(current).toHaveCount(1);
	await expect(current).toContainText('3');
	expect(await current.evaluate((el) => getComputedStyle(el).boxShadow)).not.toBe('none');
	const past = record(page).locator('.record-row[data-state="past"]').first();
	expect(await past.evaluate((el) => getComputedStyle(el).boxShadow)).toBe('none');

	// Tapping a number, or an empty row, does nothing: the pane stays where it was.
	await record(page)
		.locator('.row-num', { hasText: /^Row\s*3$/ })
		.click();
	await record(page)
		.locator('.row-num', { hasText: /^Row\s*8$/ })
		.click();
	await expect(page.getByRole('navigation', { name: 'Panes' }).locator('[aria-current="page"]')).toContainText(
		'Public Record',
	);

	await ctx.close();
});

// A line whose post is loaded lands at once; one whose post isn't says "…" in the arrow's own place
// while the server is asked, and goes on waiting through a look at another list or pane (owner,
// 2026-12-27).
test('Events: a line says "…" for its arrow only while its post is fetched', async ({ browser }) => {
	const { ctx, page, tableId } = await openTable(browser, {
		phase: 'main_event',
		players: ['alice', 'bob'],
		current_row: 5,
		rankings: { knowledge: [1, 0] },
		plans: [{ preparer_idx: 0, plan_type: 'seek_answers', category: 'knowledge', row: 5, row_order: 0 }],
	});
	const seek = await planID(page, tableId, 'seek_answers');
	expect((await page.request.post(`/api/plans/${seek}/resolve`)).ok()).toBeTruthy();
	await reloadTable(page);
	await openPane(page, 'Public Record');
	const line = lines(page).filter({ hasText: 'Seek Answers' });
	const panes = page.getByRole('navigation', { name: 'Panes' }).locator('[aria-current="page"]');
	const feed = page.locator('[data-pane="chat"] .feed');
	const post = feed.locator(`[data-code="plan.resolving"]`);

	// Loaded: every state the line passes through is seen, not only the last.
	await line.evaluate((el) => {
		const seen: string[] = ((window as unknown as { waits: string[] }).waits = []);
		new MutationObserver(() => {
			if (el.getAttribute('aria-busy')) seen.push(el.textContent!);
		}).observe(el, { attributes: true, childList: true, subtree: true });
	});
	await line.click();
	await expect(panes).toContainText('Chat');
	expect(await page.evaluate(() => (window as unknown as { waits: string[] }).waits)).toEqual([]);

	const bob = await playerContext(browser, 'bob');
	await talkPastTheWindow(tableId, bob.request, ctx.request);
	await reloadTable(page);
	await openPane(page, 'Public Record');
	const held = await holdAnchors(page);
	const mark = line.locator('.row-mark');
	const before = [await line.boundingBox(), await mark.boundingBox()];
	await line.click();
	await expect(mark).toHaveText('…');
	await expect(mark.locator('svg')).toHaveCount(0);
	await expect(line).toHaveAttribute('aria-busy', 'true');
	await expect(line).toHaveAccessibleName('Seek Answers by alice, Resolving. Open in Chat');
	expect([await line.boundingBox(), await mark.boundingBox()]).toEqual(before);

	// The list is unmounted by Laws and drawn again by Events; the wait is not its to forget.
	await openRecordTab(page, 'Laws');
	await openRecordTab(page, 'Events');
	await expect(mark).toHaveText('…');
	// It still takes the phone to Chat from wherever the player has gone.
	await openPane(page, 'Play');
	await held.release(0);
	await expect(panes).toContainText('Chat');
	await expectLanded(feed, post);

	await bob.close();
	await ctx.close();
});

test('Events: a war the server stored as "make" is not shown as a Make', async ({ browser }) => {
	const { ctx, page, tableId } = await openTable(browser, {
		phase: 'main_event',
		players: ['alice', 'bob', 'carol'],
		current_row: 3,
		plans: [{ preparer_idx: 0, plan_type: 'make_war', category: 'power', row: 3, row_order: 0 }],
	});
	const war = await planID(page, tableId, 'make_war');

	// Make War closes in one step, and the server writes result = "make" when it does.
	expect((await page.request.post(`/api/plans/${war}/resolve`)).ok()).toBeTruthy();
	const stored = await (await page.request.get(`/api/tables/${tableId}/plans`)).json();
	const row = stored.plans.find((p: { id: number }) => p.id === war);
	expect(row.status).toBe('resolved');
	expect(row.result).toBe('make');

	// The record shows the war and nothing about how it fared.
	await reloadTable(page);
	await openPane(page, 'Public Record');
	const line = lines(page).filter({ hasText: 'Make War' });
	await expect(line).toHaveCount(1);
	await expect(line.locator('.status-word')).toHaveCount(0);
	await expect(line).not.toContainText(/\bMake\b(?!\s+War)/);

	await ctx.close();
});

test('Events: the plan being played says "Resolving", and no other line says anything', async ({ browser }) => {
	const { ctx, page, tableId } = await openTable(browser, {
		phase: 'main_event',
		players: ['alice', 'bob', 'carol'],
		current_row: 5,
		rankings: { knowledge: [1, 2, 0] },
		plans: [
			{ preparer_idx: 0, plan_type: 'seek_answers', category: 'knowledge', row: 5, row_order: 0 },
			{ preparer_idx: 1, plan_type: 'exchange_courtiers', category: 'esteem', row: 9, row_order: 0 },
		],
	});
	const seek = await planID(page, tableId, 'seek_answers');
	expect((await page.request.post(`/api/plans/${seek}/resolve`)).ok()).toBeTruthy();

	await reloadTable(page);
	await openPane(page, 'Public Record');
	const words = record(page).locator('.status-word');
	await expect(words).toHaveCount(1);
	await expect(words).toHaveText('Resolving');
	await expect(lines(page).filter({ hasText: 'Seek Answers' }).locator('.status-word')).toHaveText('Resolving');
	// Resolving takes no colour: it is where the table is, not how it fared.
	await expect(words).not.toHaveClass(/success|danger/);

	await ctx.close();
});

test('Events: in the Prologue the record shows thirteen blank rows under the Prologue’s own row', async ({
	browser,
}) => {
	const { ctx, page } = await openTable(browser, {
		phase: 'prologue_closing',
		players: ['alice', 'bob'],
	});
	await openPane(page, 'Public Record');

	// The row that said when play starts is gone: the Prologue has a row of its own above row 1, and it
	// is the current one while the Prologue is played.
	await expect(record(page).getByText('Play starts')).toHaveCount(0);
	const prologue = record(page).locator('.prologue-row');
	await expect(prologue.locator('.edge-label')).toHaveText('The Prologue');
	await expect(prologue).toHaveAttribute('data-state', 'current');
	expect(await prologue.evaluate((el) => getComputedStyle(el).boxShadow)).not.toBe('none');
	expect(await prologue.locator('svg').count()).toBe(1);
	const rowOne = record(page).locator('.record-row').first();
	expect((await prologue.boundingBox())!.y).toBeLessThan((await rowOne.boundingBox())!.y);

	await expect(record(page).locator('.record-row')).toHaveCount(13);
	await expect(lines(page)).toHaveCount(0);
	// None of the thirteen is current before play starts, and the Shake-Up row is drawn with the
	// house burst, not a typed star.
	await expect(record(page).locator('.record-row[data-state="current"]')).toHaveCount(0);
	await expect(record(page).locator('.shakeup-row .burst svg')).toHaveCount(1);
	await expect(record(page)).not.toContainText('✶');

	await ctx.close();
});

test('Events: once play has started the Prologue’s row stays, faint, and nothing says when play starts', async ({
	browser,
}) => {
	const { ctx, page } = await openTable(browser, { phase: 'main_event', players: ['alice', 'bob'] });
	await openPane(page, 'Public Record');
	await expect(record(page).locator('.record-row')).toHaveCount(13);
	await expect(record(page).getByText('Play starts')).toHaveCount(0);
	const prologue = record(page).locator('.prologue-row');
	await expect(prologue).toHaveAttribute('data-state', 'past');
	expect(await prologue.evaluate((el) => getComputedStyle(el).boxShadow)).toBe('none');
	await ctx.close();
});

test('Events, Laws and Rumors: each tab starts with its heading, at the same place, and its "?" opens Help at the Public Record', async ({
	browser,
}) => {
	const { ctx, page } = await openTable(browser, { phase: 'main_event', players: ['alice', 'bob'] });
	await openPane(page, 'Public Record');
	const tops: number[] = [];
	for (const tab of ['Events', 'Laws', 'Rumors'] as const) {
		await openRecordTab(page, tab);
		const heading = record(page).locator('.record-heading');
		await expect(heading.getByRole('heading', { name: tab })).toBeVisible();
		const box = (await heading.boundingBox())!;
		expect(box.height, 'the 44px the "?" fills').toBeGreaterThanOrEqual(44);
		tops.push(box.y);
		await heading.getByRole('button', { name: 'Help: the Public Record' }).click();
		const help = page.getByRole('dialog').filter({ has: page.getByText('How to play', { exact: true }) });
		await expect(help.locator('nav.tabs [aria-pressed="true"]')).toHaveText('Public Record');
		await expect(help).toContainText("Laws and rumors in the Public Record are part of the story you're telling.");
		await help.getByRole('button', { name: 'Close' }).click();
		await expect(help).toHaveCount(0);
	}
	// The heading doesn't jump as you switch tabs.
	expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(1);
	await ctx.close();
});

test('Laws and Rumors: an empty tab says what they are, in the short form for its own', async ({ browser }) => {
	const { ctx, page } = await openTable(browser, {
		phase: 'main_event',
		players: ['alice', 'bob'],
		laws: [],
		rumors: [],
	});
	await openRecordTab(page, 'Laws');
	const lr = page.locator('.laws-rumors');
	await expect(lr).toContainText('No laws yet.');
	await expect(lr).toContainText(
		"Laws are part of the story you're telling, and are up to the Monarch to enforce. They affect your characters but not any dice.",
	);
	await expect(lr).not.toContainText('Rumors are part');
	await openRecordTab(page, 'Rumors');
	await expect(lr).toContainText('No rumors yet.');
	await expect(lr).toContainText(
		"Rumors are part of the story you're telling, and may or may not be true. They affect your characters but not any dice.",
	);
	await expect(lr).not.toContainText('Laws are part');
	await ctx.close();
});

test('Laws: an entry you have not seen starts with the dot, which stays while you read and is gone when you return', async ({
	browser,
}) => {
	const { ctx, page } = await openTable(browser, { phase: 'main_event', players: ['alice', 'bob'] });
	// The seeded law and rumor are new to alice, and the chip says so.
	await openRecordTab(page, 'Laws');
	const entry = page.locator('.laws-rumors .lr-item').first();
	await expect(entry).toBeVisible();
	const dot = entry.getByRole('img', { name: 'new' });
	await expect(dot).toBeVisible();

	// Opening the list tells the server it is seen, and the chip's dot goes (the
	// table page does that), but the entry keeps its dot while you are reading it:
	// it would otherwise disappear the moment it was drawn.
	const lawsChip = page.getByRole('navigation', { name: 'Public Record' }).getByRole('button', { name: /Laws/ });
	await expect(lawsChip.getByRole('img')).toHaveCount(0);
	await expect(dot).toBeVisible();

	// Flip to Rumors and back (the same list, mounted once): the law has been seen.
	await openRecordTab(page, 'Rumors');
	await expect(page.locator('.laws-rumors .lr-item').first().getByRole('img', { name: 'new' })).toBeVisible();
	await openRecordTab(page, 'Laws');
	await expect(page.locator('.laws-rumors .lr-item').first()).toBeVisible();
	await expect(page.locator('.laws-rumors .lr-item').first().getByRole('img', { name: 'new' })).toHaveCount(0);

	// It is the server that remembers: a reload comes back with no dot anywhere.
	await reloadTable(page);
	await openRecordTab(page, 'Laws');
	await expect(page.locator('.laws-rumors .lr-item').first()).toBeVisible();
	await expect(page.locator('.laws-rumors').getByRole('img', { name: 'new' })).toHaveCount(0);

	await ctx.close();
});

test('Laws: your own edit is not new to you, and only the writer gets Edit', async ({ browser }) => {
	const { ctx, page, tableId } = await openTable(browser, {
		phase: 'main_event',
		players: ['alice', 'bob'],
	});
	await openRecordTab(page, 'Laws');
	const entry = page.locator('.laws-rumors .lr-item').first();

	// alice is the seeded law's signatory, so the law carries a bordered, 44px Edit
	// button in place of the old small "edit" link.
	const edit = entry.getByRole('button', { name: 'Edit' });
	await expect(edit).toBeVisible();
	expect((await edit.boundingBox())!.height).toBeGreaterThanOrEqual(44);
	expect(await edit.evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe('1px');

	await edit.click();
	await page.getByLabel('Law text').fill('No private armies in the capital.');
	await page.getByRole('button', { name: 'Save' }).click();
	await expect(page.locator('.laws-rumors .lr-item').first()).toContainText('No private armies in the capital.');
	// The edit drew a new revision, which is above the marker the list opened with,
	// and would read as new to the person who just wrote it. It doesn't.
	await expect(page.locator('.laws-rumors').getByRole('img', { name: 'new' })).toHaveCount(0);

	// bob did not write it: no Edit for him, and it is new to him (he hasn't looked).
	const bobCtx = await browser.newContext({ baseURL: E2E, viewport: PHONE });
	expect((await bobCtx.request.post('/api/dev/login?username=bob')).ok()).toBeTruthy();
	const bobPage = await bobCtx.newPage();
	await visitTable(bobPage, tableId);
	await expect(tableTitle(bobPage)).not.toHaveText('');
	await openRecordTab(bobPage, 'Laws');
	const bobEntry = bobPage.locator('.laws-rumors .lr-item').first();
	await expect(bobEntry).toContainText('No private armies in the capital.');
	await expect(bobEntry.getByRole('button', { name: 'Edit' })).toHaveCount(0);
	await expect(bobEntry.getByRole('img', { name: 'new' })).toBeVisible();

	await bobCtx.close();
	await ctx.close();
});

test('Rumors: plain entries, a name beside its shape, and no cards', async ({ browser }) => {
	const { ctx, page, tableId } = await openTable(browser, {
		phase: 'main_event',
		players: ['alice', 'bob'],
		rumors: ['She reads letters that were never meant for her.'],
	});
	await openRecordTab(page, 'Rumors');
	const entry = page.locator('.laws-rumors .lr-item').first();
	await expect(entry).toContainText('She reads letters');
	await expect(entry).toContainText('Spread by');

	// A plain entry: no fill and no box of its own, a line under it.
	const style = await entry.evaluate((el) => {
		const s = getComputedStyle(el);
		return {
			bg: s.backgroundColor,
			radius: s.borderTopLeftRadius,
			bottom: s.borderBottomWidth,
			left: s.borderLeftWidth,
		};
	});
	expect(style.bg).toBe('rgba(0, 0, 0, 0)');
	expect(style.radius).toBe('0px');
	expect(style.left).toBe('0px');
	expect(style.bottom).toBe('1px');

	// The list's own total sits beside its heading.
	await expect(page.locator('.laws-rumors .record-heading')).toContainText('Rumors');
	await expect(page.locator('.laws-rumors .record-heading .count')).toHaveText('1');

	// The seeded rumor's source is bob, who typed it: alice gets no Edit, bob does.
	await expect(entry.getByRole('button', { name: 'Edit' })).toHaveCount(0);
	const bobCtx = await playerContext(browser, 'bob');
	const bobPage = await bobCtx.newPage();
	await visitTable(bobPage, tableId);
	await openRecordTab(bobPage, 'Rumors');
	await expect(bobPage.locator('.laws-rumors .lr-item').first().getByRole('button', { name: 'Edit' })).toBeVisible();

	await bobCtx.close();
	await ctx.close();
});

// Who and on which row come from the plans, which GET /state doesn't carry, so a page opened after
// the Main Event has to read them for itself.
test('a page opened afresh in the Shake-Up, or after the end, names who and on which row', async ({ browser }) => {
	const names = ['rec_alice', 'rec_bob', 'rec_carol'];
	const { ctx, page, tableId, players } = await openTable(
		browser,
		{
			phase: 'main_event',
			players: names,
			current_row: 13,
			rankings: { esteem: [0, 1, 2] },
			plans: [{ preparer_idx: 0, plan_type: 'spread_propaganda', category: 'esteem', row: 13, row_order: 0 }],
		},
		'rec_alice',
	);
	const others = await Promise.all(names.slice(1).map((n) => playerContext(browser, n)));
	const contexts = [ctx, ...others];
	try {
		// Off the table before the API plays on. Left open, her page asks for a scene
		// idea when the plan resolves, and the request can arrive after the turn has
		// ended, which the server refuses with a 403 the console guard fails on.
		await page.goto('about:blank');
		// Alice's propaganda makes, so the record has an entry that came of a plan.
		const post = async (path: string, data?: unknown) => {
			const res = await ctx.request.post(`/api${path}`, { data });
			expect(res.ok(), `${path}: ${await res.text()}`).toBeTruthy();
		};
		const plan = await planID(page, tableId, 'spread_propaganda');
		await post(`/plans/${plan}/resolve`);
		await post(`/plans/${plan}/sp-cast-roll`, { narration: 'Pamphlets.' });
		const { roll } = await (await ctx.request.get(`/api/tables/${tableId}/rolls/active`)).json();
		await post('/dev/force-roll', { roll_id: roll.id, outcome: 'make' });
		await post(`/plans/${plan}/create-artifact`, {
			narration: 'The guilds stop bowing.',
			name: 'Grey ribbons',
			marginalia: ['worn at the wrist'],
		});
		// Row 13 ends as any row does, and the Shake-Up begins.
		await post(`/tables/${tableId}/scenes`, {
			situation: 'The last evening.',
			location_custom: 'The Orangery',
			time_elapsed: 'days',
			present_peer_ids: [],
		});
		await post(`/tables/${tableId}/end-scene`, { record_line: 'The last evening.' });
		await post(`/tables/${tableId}/pass-focus`);

		const phase = async () => (await (await ctx.request.get(`/api/tables/${tableId}/state`)).json()).game.phase;
		const expectNamed = async () => {
			const fresh = await ctx.newPage();
			await visitTable(fresh, tableId);
			await openRecordTab(fresh, 'Rumors');
			await expect(fresh.locator('.laws-rumors section[aria-label="Truths"] .lr-item')).toHaveText(
				/The\s+guilds\s+stop\s+bowing\.\s*Caused\s+by\s*rec_alice\s*on\s+Row\s+13/,
			);
			await fresh.close();
		};
		expect(await phase()).toBe('shake_up');
		await expectNamed();
		await playShakeUpToEnd((n) => contexts[names.indexOf(n)].request, tableId, players);
		expect(await phase()).toBe('ended');
		await expectNamed();
	} finally {
		await Promise.all(contexts.map((c) => c.close()));
	}
});
