import { test, expect, type APIRequestContext, type Page } from './fixtures';
import {
	afterTwoFrames,
	cleanupGameAfterEach,
	expectHeading,
	reloadTable,
	serverHasCaughtUp,
	visitTable,
	watchFrames,
} from './helpers';
import { playerContext, seedGame } from './helpers/endgame';

// "Claim a new title" on a peer whose four marginalia are full (owner, 2026-12-15): the title
// goes onto one of the marginalia, which the spender picks and rewrites when the cost is settled.
//
// The first spec plays the case that used to stick a spend for good: the claim is announced on a peer
// with room, a fourth marginalia is added while it is open, and the cost is settled with the
// peer full. The second announces on a peer that is already full. Both read at phone width, as the
// spender, and as the other player, whose copy of the spender's screen is greyed.

const track = cleanupGameAfterEach();

interface Marginalia {
	id: number;
	text: string;
	is_torn: boolean;
	title: string | null;
}
interface PeerRow {
	id: number;
	name: string;
	owner_id: number;
	asset_type: string;
	marginalia: Marginalia[];
}

async function peersOf(request: APIRequestContext, gameID: number, ownerID: number): Promise<PeerRow[]> {
	const res = await request.get(`/api/tables/${gameID}/assets`);
	expect(res.ok()).toBeTruthy();
	const all = ((await res.json()) as { assets: PeerRow[] }).assets;
	return all.filter((a) => a.owner_id === ownerID && a.asset_type === 'peer');
}

async function addNote(request: APIRequestContext, assetID: number, text: string) {
	const res = await request.post(`/api/assets/${assetID}/marginalia`, { data: { text } });
	expect(res.ok(), `adding a marginalia: ${res.status()} ${await res.text()}`).toBeTruthy();
}

/** A two-player Shake-Up in the Power act, in the spending step, with an ordinary peer of the spender's
 *  (a main character may bear a title too, owner 2026-12-15: the integration tests claim on both) carrying
 *  `notes` marginalia in all. The spender is whoever the server says announces first. */
async function openPowerSpend(browser: import('@playwright/test').Browser, notes: number) {
	const seeded = await seedGame({
		phase: 'shake_up',
		players: ['alice', 'bob'],
		shake_up_tokens: 3,
		shake_up_step: 'spending',
		shake_up_category: 'power',
	});
	track(seeded.game_id);
	const ctxs = Object.fromEntries(
		await Promise.all(['alice', 'bob'].map(async (n) => [n, await playerContext(browser, n)] as const)),
	);
	const st = await (await ctxs.alice.request.get(`/api/tables/${seeded.game_id}/shake-up`)).json();
	const spender = seeded.players.find((p) => p.id === st.current_actor)!;
	const other = seeded.players.find((p) => p.id !== st.current_actor)!;
	const spenderCtx = ctxs[spender.display_name];

	const made = await spenderCtx.request.post(`/api/dev/tables/${seeded.game_id}/assets`, {
		data: { asset_type: 'peer', name: 'Vessa the Quiet', is_main_character: false, marginalia: ['old marginalia 1'] },
	});
	expect(made.ok(), await made.text()).toBeTruthy();
	const peerID = (await made.json()).asset.id as number;
	for (let i = 1; i < notes; i++) await addNote(spenderCtx.request, peerID, `old marginalia ${i + 1}`);
	const peer = (await peersOf(spenderCtx.request, seeded.game_id, spender.id)).find((a) => a.id === peerID)!;

	const pages: Record<string, Page> = {};
	const frames: Record<string, string[]> = {};
	for (const n of Object.keys(ctxs)) {
		pages[n] = await ctxs[n].newPage();
		frames[n] = watchFrames(pages[n]);
		await visitTable(pages[n], seeded.game_id);
	}
	return {
		/** Before reading the other player's page for something a tap of the spender's must NOT have put there. */
		otherCaughtUp: async () => {
			const n = other.display_name;
			await serverHasCaughtUp(frames[n], ctxs[n].request, seeded.game_id);
			await afterTwoFrames(pages[n]);
		},
		id: seeded.game_id,
		spender,
		other,
		peer,
		spenderCtx,
		spenderPage: pages[spender.display_name],
		otherPage: pages[other.display_name],
		close: () => Promise.all(Object.values(ctxs).map((c) => c.close())),
	};
}

type Game = Awaited<ReturnType<typeof openPowerSpend>>;

/** The spender announces "Claim a new title": the Spymaster, on `peer`. Returns the claim form for a look first. */
async function fillClaimForm(g: Game) {
	const page = g.spenderPage;
	await page.getByRole('button', { name: 'Claim a new title' }).click();
	await page.getByRole('button', { name: /^The Spymaster/ }).click();
	await page.getByRole('checkbox', { name: g.peer.name, exact: true }).click();
}

/** The other player lets it stand; the window closes and the cost is the spender's to settle. */
async function otherLetsItStand(g: Game) {
	await expect(g.otherPage.locator('.react-controls .main .action-btn')).toHaveText('Let it stand');
	await g.otherPage.locator('.react-controls .main .action-btn').click();
	await expectHeading(g.spenderPage, /^Your\s+move\.\s+Pay\s+or\s+abandon\s+the\s+choice$/);
}

const chip = (p: Page, name: string) => p.getByRole('button', { name: new RegExp(`^View ${name}'s retinue`) });
const picker = (p: Page) => p.locator('.title-note');
const tiles = (p: Page) => picker(p).locator('.su-note');
/** The claim's line is pushed after its broadcast on the same socket: once it is in, the page has had both. */
const claimHeard = (p: Page) => expect(p.getByText(/to\s+claim\s+the\s+title/)).toHaveCount(1);
const field = (p: Page) => picker(p).getByRole('textbox', { name: 'The marginalia as it will read' });

async function titledPeer(g: Game): Promise<PeerRow> {
	return (await peersOf(g.spenderCtx.request, g.id, g.spender.id)).find((a) => a.id === g.peer.id)!;
}

test('a claim whose peer filled up while it was open: pick a marginalia, word it, commit', async ({ browser }) => {
	// Three marginalia at the announce: the peer has room, as it always did.
	const g = await openPowerSpend(browser, 3);
	const { spenderPage: spender, otherPage: other } = g;
	await fillClaimForm(g);
	await expect(spender.getByText("This peer's marginalia are full")).toHaveCount(0);
	await expect(spender.getByText(/Marginalia\s+text\s+\(optional/)).toBeVisible(); // a free slot: the words are asked now
	await spender.getByRole('textbox', { name: /Marginalia\s+text/ }).fill('Ears in every wall');
	await spender.getByRole('button', { name: /^Announce/ }).click();

	// A fourth marginalia is added while the spend is open (the retinue has no phase check): today's stuck case.
	await expect(spender.locator('.spend-panel')).toBeVisible();
	await addNote(g.spenderCtx.request, g.peer.id, 'a fourth, added while it was open');
	await otherLetsItStand(g);

	// The cost is settled: the spender picks which marginalia carries the title.
	await expect(picker(spender).getByRole('heading', { name: 'Marginalia to carry The Spymaster' })).toBeVisible();
	await expect(tiles(spender)).toHaveCount(4);
	const commit = spender.getByRole('button', { name: 'Commit' });
	await expect(commit, 'nothing picked: Commit waits').toBeDisabled();
	await expect(field(spender)).toHaveCount(0);
	// Words say "marginalia", never "note".
	await expect(picker(spender)).not.toContainText(/\bnotes?\b/i);
	await spender.screenshot({ path: 'test-results/title-picker-settled.png' });

	// The other player's copy is the spender's screen, greyed, with nothing picked and no field.
	await expect(other.locator('[data-watching="true"] .title-note')).toBeVisible();
	await expect(
		other.locator('.title-note').getByRole('heading', { name: 'Marginalia to carry The Spymaster' }),
	).toBeVisible();
	await expect(other.locator('.title-note .su-note[aria-pressed="true"]')).toHaveCount(0);
	await expect(other.locator('.title-note textarea')).toHaveCount(0);

	// Pick the fourth: the field opens with the title, then the marginalia's words.
	await tiles(spender).nth(3).click();
	await expect(tiles(spender).nth(3)).toHaveAttribute('aria-pressed', 'true');
	// ...the title first, in the player's own words from the announce, not the bare name.
	await expect(field(spender)).toHaveValue('Ears in every wall — a fourth, added while it was open');
	await expect(commit).toBeEnabled();
	await g.otherCaughtUp();
	await expect(other.locator('.title-note textarea'), 'a pick draws no field in a copy').toHaveCount(0);
	await spender.screenshot({ path: 'test-results/title-picker-editing.png' });

	// What is typed is kept, whatever happens to the marginalia meanwhile: the spender edits the same
	// one in the retinue, reloads, and picks it again: their words, not the new prefill.
	await field(spender).fill('Keeps the realm’s secrets — The Spymaster');
	const edit = await g.spenderCtx.request.put(`/api/assets/${g.peer.id}/marginalia/4`, {
		data: { text: 'a fourth, reworded in the retinue' },
	});
	expect(edit.ok(), await edit.text()).toBeTruthy();
	await reloadTable(spender);
	await expect(tiles(spender)).toHaveCount(4);
	await tiles(spender).nth(3).click();
	await expect(field(spender)).toHaveValue('Keeps the realm’s secrets — The Spymaster');
	// The copy has heard of the edit, so it is drawing what there is now: nothing the spender typed.
	await expect(tiles(other).nth(3)).toContainText('a fourth, reworded in the retinue');
	await g.otherCaughtUp(); // and of anything the pick just made might have sent
	await expect(other.locator('.title-note textarea'), 'a copy has no field').toHaveCount(0);
	await expect(other.locator('.title-note'), 'a copy never shows what the spender typed').not.toContainText(
		'Keeps the realm',
	);
	// Another pick and back again keeps them too.
	await tiles(spender).nth(0).click();
	await expect(field(spender)).toHaveValue('Ears in every wall — old marginalia 1');
	await tiles(spender).nth(3).click();
	await expect(field(spender)).toHaveValue('Keeps the realm’s secrets — The Spymaster');

	// Too long: the field says so and the button waits.
	await field(spender).fill('x'.repeat(165));
	await expect(picker(spender)).toContainText('5 characters over the 160 limit');
	await expect(commit).toBeDisabled();
	// Cleared: the field stays cleared (it is theirs), the button waits and says why.
	await field(spender).fill('');
	await expect(picker(spender)).toContainText('Write what this marginalia should say to continue.');
	await expect(commit).toBeDisabled();
	await field(spender).fill('Keeps the realm’s secrets — The Spymaster');
	await expect(picker(spender)).not.toContainText('Write what this marginalia should say');
	await expect(commit).toBeEnabled();

	// One tap commits: the spend closes and the marginalia now bears the title, worded as typed.
	await commit.dblclick();
	await expect(spender.locator('.spend-panel')).toHaveCount(0);
	const after = await titledPeer(g);
	expect(after.marginalia).toHaveLength(4);
	expect(after.marginalia[3]).toMatchObject({ text: 'Keeps the realm’s secrets — The Spymaster', title: 'spymaster' });
	expect(after.marginalia.filter((m) => m.title != null)).toHaveLength(1);

	// The other player's screen has the new words and the dot with no reload: the table is told of a
	// title put on a marginalia it already holds as an update, not as an addition it would ignore.
	await chip(other, g.spender.display_name).click();
	const sheet = other.getByRole('dialog');
	await sheet.getByRole('button', { name: /Vessa\s+the\s+Quiet/ }).click();
	await expect(sheet.locator('li.card-line', { hasText: 'Keeps the realm’s secrets — The Spymaster' })).toBeVisible();
	await sheet.getByRole('button', { name: 'Close' }).click();

	// One log line for the claim, quoting the words, and no separate "edited" line.
	await expect(spender.getByText(/to\s+claim\s+the\s+title/)).toHaveCount(1);
	await expect(spender.locator('.log-quote', { hasText: 'Keeps the realm’s secrets — The Spymaster' })).toHaveCount(1);
	// (The chat hides an edit's line as bookkeeping, so the log is read: the one edit is the retinue's, above.)
	const log = await (await g.spenderCtx.request.get(`/api/tables/${g.id}/posts`)).text();
	expect(log.match(/marginalia\.edited/g), 'no separate "edited" line for the claim').toHaveLength(1);
	await g.close();
});

test('a claim announced on a peer that is already full: no words asked yet, the pick comes when the cost is settled', async ({
	browser,
}) => {
	const g = await openPowerSpend(browser, 4);
	const { spenderPage: spender } = g;
	await fillClaimForm(g);
	await expect(spender.getByText("This peer's marginalia are full")).toBeVisible();
	await expect(spender.getByText(/Marginalia\s+text\s+\(optional/)).toHaveCount(0);
	await spender.screenshot({ path: 'test-results/title-claim-form-full.png' });
	await spender.getByRole('button', { name: /^Announce/ }).click();
	await otherLetsItStand(g);

	// Abandoning was never held up by the pick; committing is, until one is chosen.
	await expect(spender.getByRole('button', { name: 'Commit' })).toBeDisabled();
	await tiles(spender).nth(0).click();
	await expect(field(spender)).toHaveValue('The Spymaster — ' + (await tiles(spender).nth(0).innerText()).trim());
	await spender.getByRole('button', { name: 'Commit' }).click();
	await expect(spender.locator('.spend-panel')).toHaveCount(0);
	const after = await titledPeer(g);
	expect(after.marginalia).toHaveLength(4);
	expect(after.marginalia[0].title).toBe('spymaster');
	await g.close();
});

test('an announced claim keeps the typed words on screen until the open spend is drawn', async ({ browser }) => {
	const g = await openPowerSpend(browser, 3);
	const { spenderPage: spender } = g;
	await fillClaimForm(g);
	await spender.getByRole('textbox', { name: /Marginalia\s+text/ }).fill('Ears in every wall');

	const release = await holdSnapshots(spender);
	const answered = spender.waitForResponse(/\/shake-up\/spend$/);
	await spender.getByRole('button', { name: /^Announce/ }).click();
	await answered;
	await spender.waitForTimeout(300);
	// Found by its element: an inert form is out of the accessibility tree.
	await expect(spender.locator('.announce-form input[type="text"]')).toHaveValue('Ears in every wall');
	await expect(spender.locator('.announce-form')).toHaveAttribute('inert', '');

	release();
	await expect(spender.locator('.spend-panel')).toBeVisible();
	await g.close();
});

/** Holds every GET of the Shake-Up snapshot on `page` until `release()`, as a slow phone would. */
async function holdSnapshots(page: Page) {
	let release!: () => void;
	const gate = new Promise<void>((resolve) => (release = resolve));
	await page.route(/\/api\/tables\/\d+\/shake-up$/, async (route) => {
		if (route.request().method() !== 'GET') return route.continue();
		await gate;
		await route.continue();
	});
	return release;
}

/** A claim announced on a peer with three marginalia, a fourth added while it was open, the cost settled
 *  and the fourth picked: the spender's field open on its prefill. `raise` settles the cost that much higher. */
async function pickedFourth(browser: import('@playwright/test').Browser, raise = false) {
	const g = await openPowerSpend(browser, 3);
	const { spenderPage: spender, otherPage: other } = g;
	await fillClaimForm(g);
	await spender.getByRole('textbox', { name: /Marginalia\s+text/ }).fill('Ears in every wall');
	await spender.getByRole('button', { name: /^Announce/ }).click();
	await expect(spender.locator('.spend-panel')).toBeVisible();
	await addNote(g.spenderCtx.request, g.peer.id, 'a fourth, added while it was open');
	if (raise) {
		await other.getByRole('button', { name: 'Increase the move by 1' }).click();
		await other.locator('.react-controls .main .action-btn').click();
		await expectHeading(spender, /^Your\s+move\.\s+Pay\s+or\s+abandon\s+the\s+choice$/);
	} else {
		await otherLetsItStand(g);
	}
	await tiles(spender).nth(3).click();
	const prefill = 'Ears in every wall — a fourth, added while it was open';
	await expect(field(spender)).toHaveValue(prefill);
	await expect(tiles(other)).toHaveCount(4);
	return { g, spender, other, prefill };
}

// The server titles the marginalia and broadcasts it a moment before the spend's own refetch shows
// the spend committed. In that gap nothing may say the claim failed ("can no longer carry the title"),
// the field must not double the title or fall back to the prefill, and the list must stay as it was.
// The refetch is held for a second and a half, as a phone's would be.
for (const typed of [false, true]) {
	test(`a claim that has landed but whose refetch is slow (${typed ? 'words typed first' : 'field untouched'}): no failure notice, the field and list as they were`, async ({
		browser,
	}) => {
		const { g, spender, other, prefill } = await pickedFourth(browser);
		const words = typed ? 'Words I typed myself — The Spymaster' : prefill;
		if (typed) await field(spender).fill(words);

		const releaseSpender = await holdSnapshots(spender);
		const releaseOther = await holdSnapshots(other);
		await spender.getByRole('button', { name: 'Commit' }).click();
		// The claim lands on the server and its broadcast reaches both screens; the refetches are held.
		await expect.poll(async () => (await titledPeer(g)).marginalia[3].title).toBe('spymaster');
		for (const page of [spender, other]) await claimHeard(page);

		for (const [who, page] of [
			['the spender', spender],
			['the other player', other],
		] as const) {
			await expect(page.getByText(/can\s+no\s+longer\s+carry/), `${who}: no failure notice`).toHaveCount(0);
			await expect(tiles(page), `${who}: the list is as it was`).toHaveCount(4);
		}
		await expect(field(spender), 'the field keeps what was sent').toHaveValue(words);
		await expect(field(spender), 'and is locked until the spend closes').toBeDisabled();
		for (const tile of await tiles(spender).all()) {
			await expect(tile, 'no other marginalia can be picked').toBeDisabled();
		}
		await expect(spender.getByRole('button', { name: 'Commit' }), 'nothing more can be sent').toBeDisabled();
		expect((await titledPeer(g)).marginalia[3].text, 'what the server holds is what was sent').toBe(words);

		releaseSpender();
		releaseOther();
		await expect(spender.locator('.spend-panel')).toHaveCount(0);
		await expect(other.locator('.spend-panel')).toHaveCount(0);
		// The saved copy went with the accepted commit: a reload, or the next claim, brings no old words back.
		const saved = await spender.evaluate(() =>
			Object.keys(window.localStorage).filter((k) => k.includes('shakeup:titlenote')),
		);
		expect(saved).toEqual([]);
		await g.close();
	});
}

// An abandon sends no words, so it must not change them either: the field keeps what was on screen, locked,
// until the refetch closes the spend (the accepted answer drops the saved copy, so left to itself the field
// would fall back to the prefill).
test('an abandoned claim whose refetch is slow: the words stay as typed, and everything is off', async ({
	browser,
}) => {
	const { g, spender } = await pickedFourth(browser, true);
	const words = 'Words I typed myself — The Spymaster';
	await field(spender).fill(words);

	const release = await holdSnapshots(spender);
	const answered = spender.waitForResponse(/\/shake-up\/commit$/);
	await spender.getByRole('button', { name: 'Abandon' }).click();
	await answered;
	await spender.waitForTimeout(300);
	await expect(field(spender), 'the words are as they were').toHaveValue(words);
	await expect(field(spender)).toBeDisabled();
	await expect(spender.getByRole('button', { name: 'Pay 1 more' })).toBeDisabled();
	await expect(spender.getByRole('button', { name: 'Abandon' })).toBeDisabled();
	for (const tile of await tiles(spender).all()) await expect(tile).toBeDisabled();

	release();
	await expect(spender.locator('.spend-panel')).toHaveCount(0);
	await g.close();
});

// The commit's own broadcast can arrive, and the spend's refetch land, before the commit's answer
// does. Handling the answer must not read the spend that is gone by then (it threw "Cannot read
// properties of null", showed it as an error after a claim that worked, and never dropped the saved copy).
test('a commit whose answer arrives after its broadcast and the refetch: no error, and the saved words are dropped', async ({
	browser,
}) => {
	const { g, spender } = await pickedFourth(browser);
	await field(spender).fill('Words I typed myself — The Spymaster');
	const saved = () =>
		spender.evaluate(() => Object.keys(window.localStorage).filter((k) => k.includes('shakeup:titlenote')));
	expect(await saved(), 'typed words are saved while the spend is open').toHaveLength(1);

	let release!: () => void;
	const gate = new Promise<void>((resolve) => (release = resolve));
	await spender.route(/\/api\/tables\/\d+\/shake-up\/commit$/, async (route) => {
		const response = await route.fetch(); // the server takes the commit now
		await gate; // ...and the answer reaches the page only after the broadcast and the refetch have
		await route.fulfill({ response });
	});
	await spender.getByRole('button', { name: 'Commit' }).click();
	await expect(spender.locator('.spend-panel'), 'the broadcast and refetch closed the spend first').toHaveCount(0);
	release();
	await expect.poll(saved, { message: 'the saved copy went with the accepted commit' }).toEqual([]);
	await afterTwoFrames(spender);
	await expect(spender.getByText(/Cannot\s+read\s+properties/)).toHaveCount(0);
	await expect(spender.locator('[role="alert"]'), 'no error is shown for a claim that worked').toHaveCount(0);
	expect((await titledPeer(g)).marginalia[3].text).toBe('Words I typed myself — The Spymaster');
	await g.close();
});

// The commit's answer can come before its broadcast too (a late socket, and here the screen's own read
// is slow as well): then the marginalia does not bear the spend's title yet, so the screen leans on having
// sent the words: the button waits and the field keeps them, locked, until the spend closes.
test('a commit answered before its broadcast: the words are kept and locked, and nothing more can be sent', async ({
	browser,
}) => {
	const { g, spender } = await pickedFourth(browser);
	let holding = false;
	const held: string[] = [];
	let toPage!: (m: string | Buffer) => void;
	await spender.routeWebSocket(/\/ws(\?.*)?$/, (ws) => {
		const server = ws.connectToServer();
		toPage = (m) => ws.send(m);
		server.onMessage((m) => (holding ? held.push(String(m)) : ws.send(m)));
		ws.onMessage((m) => server.send(m));
	});
	await reloadTable(spender); // the socket now goes through the route
	await tiles(spender).nth(3).click();
	const words = 'Words I typed myself — The Spymaster';
	await field(spender).fill(words);

	holding = true;
	const release = await holdSnapshots(spender);
	const answered = spender.waitForResponse((r) => r.url().endsWith('/shake-up/commit'));
	await spender.getByRole('button', { name: 'Commit' }).click();
	await (await answered).finished();
	await afterTwoFrames(spender);
	expect((await titledPeer(g)).marginalia[3].title).toBe('spymaster');
	await expect(field(spender), 'the field keeps what was sent').toHaveValue(words);
	await expect(field(spender), 'and is locked').toBeDisabled();
	await expect(spender.getByRole('button', { name: 'Commit' }), 'nothing more can be sent').toBeDisabled();
	await expect(spender.getByText(/can\s+no\s+longer\s+carry/)).toHaveCount(0);

	holding = false;
	release();
	for (const m of held) toPage(m);
	await expect(spender.locator('.spend-panel')).toHaveCount(0);
	await g.close();
});

// What was sent belongs to the spend it was sent for. The same player claims again once the turn comes
// round, on the same peer (now full, one marginalia titled): the second spend's field opens on its own
// prefill and is theirs to edit, not locked on the first claim's words.
test("a second claim by the same player does not open on the first one's sent words", async ({ browser }) => {
	const { g, spender, other } = await pickedFourth(browser);
	const first = 'Words I typed myself — The Spymaster';
	await field(spender).fill(first);
	await spender.getByRole('button', { name: 'Commit' }).click();
	await expect(spender.locator('.spend-panel')).toHaveCount(0);

	// The other player takes their turn with a cheap spend, which the first lets stand.
	await other.getByRole('button', { name: 'Bump up a rank on esteem' }).click();
	await other.getByRole('button', { name: /^Announce/ }).click();
	await expect(spender.locator('.react-controls .main .action-btn')).toHaveText('Let it stand');
	await spender.locator('.react-controls .main .action-btn').click();
	await expectHeading(other, /^Your\s+move\.\s+Pay\s+or\s+abandon\s+the\s+choice$/);
	await other.getByRole('button', { name: 'Commit' }).click();

	// The turn is back: a second claim on the same peer, which now has one titled marginalia and three plain.
	await spender.getByRole('button', { name: 'Claim a new title' }).click();
	await spender.getByRole('button', { name: /^The Lawyer/ }).click();
	await spender.getByRole('checkbox', { name: g.peer.name, exact: true }).click();
	await spender.getByRole('button', { name: /^Announce/ }).click();
	await expect(other.locator('.react-controls .main .action-btn')).toHaveText('Let it stand');
	await other.locator('.react-controls .main .action-btn').click();
	await expectHeading(spender, /^Your\s+move\.\s+Pay\s+or\s+abandon\s+the\s+choice$/);

	await expect(picker(spender).getByRole('heading', { name: 'Marginalia to carry The Lawyer' })).toBeVisible();
	await expect(tiles(spender), 'the titled marginalia is not offered').toHaveCount(3);
	await tiles(spender).nth(0).click();
	await expect(field(spender)).toHaveValue('The Lawyer — old marginalia 1');
	await expect(field(spender), 'theirs to edit: not locked on the first claim').toBeEnabled();
	await expect(spender.getByRole('button', { name: 'Commit' })).toBeEnabled();
	await g.close();
});

// A commit the server refuses after the player has typed: the field is theirs again, with their words.
test('a refused commit: the error is shown, the field is editable again with the typed words, and they survive a reload', async ({
	browser,
}) => {
	const { g, spender } = await pickedFourth(browser);
	const words = 'Words I typed myself — The Spymaster';
	await field(spender).fill(words);
	// The refusal is faked in the page, not on the network: Chrome logs a red console.error for every 4xx
	// a real fetch gets, and the allow-list (tests/e2e/allowedConsoleErrors.ts) is not for growing.
	await spender.evaluate(() => {
		const real = window.fetch.bind(window);
		(window as unknown as { realFetch: typeof fetch }).realFetch = real;
		window.fetch = (input, init) =>
			String(input instanceof Request ? input.url : input).endsWith('/shake-up/commit')
				? Promise.resolve(
						new Response(JSON.stringify({ error: 'refused for the spec' }), {
							status: 409,
							headers: { 'Content-Type': 'application/json' },
						}),
					)
				: real(input, init);
	});
	await spender.getByRole('button', { name: 'Commit' }).click();
	await expect(spender.getByText('refused for the spec')).toBeVisible();
	await expect(field(spender)).toBeEnabled();
	await expect(field(spender)).toHaveValue(words);
	await expect(spender.getByRole('button', { name: 'Commit' })).toBeEnabled();
	await field(spender).fill(`${words}!`); // still theirs to edit
	await expect(field(spender)).toHaveValue(`${words}!`);
	await spender.evaluate(() => {
		window.fetch = (window as unknown as { realFetch: typeof fetch }).realFetch;
	});

	await reloadTable(spender);
	await tiles(spender).nth(3).click();
	await expect(field(spender)).toHaveValue(`${words}!`);
	await g.close();
});

// The same gap for a claim that takes the last free slot: the peer is full for a moment, which must
// not make the picker appear for a spend that never asked for one.
test('a claim that fills the last slot, with a slow refetch: no picker appears for it', async ({ browser }) => {
	const g = await openPowerSpend(browser, 3);
	const { spenderPage: spender, otherPage: other } = g;
	await fillClaimForm(g);
	await spender.getByRole('button', { name: /^Announce/ }).click();
	await otherLetsItStand(g);
	await expect(picker(spender)).toHaveCount(0);

	const releaseSpender = await holdSnapshots(spender);
	const releaseOther = await holdSnapshots(other);
	await spender.getByRole('button', { name: 'Commit' }).click();
	await expect.poll(async () => (await titledPeer(g)).marginalia.length).toBe(4);
	for (const page of [spender, other]) await claimHeard(page);
	await expect(picker(spender)).toHaveCount(0);
	await expect(picker(other)).toHaveCount(0);

	releaseSpender();
	releaseOther();
	await expect(spender.locator('.spend-panel')).toHaveCount(0);
	await g.close();
});
