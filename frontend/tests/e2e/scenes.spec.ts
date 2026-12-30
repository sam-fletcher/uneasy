import {
	test,
	expect,
	expectFailedRequest,
	request as pwRequest,
	type Browser,
	type BrowserContext,
	type Page,
} from './fixtures';
import { cleanupGameAfterEach, openPane, stepHeading, visitTable } from './helpers';
import * as sa from './helpers/seek_answers';
import { E2E } from './baseUrl';
import { expectFadeSound, fadeOf } from './helpers/fadeAudit';

// What this spec is about comes after a roll, so the roll's sheet is closed as it gets in the way.
test.use({ passRollSheets: true });

// The two scene screens: the form the focus player fills in to set a scene
// (and the read-only mirror of it everyone else watches), and the panel that
// sits on the Play pane while the scene is on. Neither has a box or a wash of
// its own now; the cards and buttons are the shared pieces.
//
// The state (the seed, a peer each, starting and ending a scene) goes over the
// API; what the three players see is read from the page at 375px, a phone, as
// each of them would. Scene BEHAVIOUR (who may claim a peer, the draft reaching
// a watcher, the submit gate) is unchanged by the redesign and was already
// covered by the Go suites; this pins that the screens still do it.

const track = cleanupGameAfterEach();
const opened: BrowserContext[] = [];
test.afterEach(async () => {
	for (const c of opened.splice(0)) await c.close().catch(() => {});
});

interface Seat {
	ctx: BrowserContext;
	page: Page;
}
interface Table {
	gameID: number;
	ids: Record<string, number>;
	alice: Seat;
	bob: Seat;
	carol: Seat;
}

/** A player's own browser context (cookies are per context), at phone width. */
async function seat(browser: Browser, name: string): Promise<Seat> {
	const ctx = await browser.newContext({ baseURL: E2E, viewport: { width: 375, height: 812 } });
	opened.push(ctx);
	const login = await ctx.request.post(`/api/dev/login?username=${name}`);
	expect(login.ok(), `login ${name}: ${await login.text()}`).toBeTruthy();
	return { ctx, page: await ctx.newPage() };
}

/**
 * A three-player main event at row 3 (so it is not the opening scene), alice
 * holding the focus marker, with a named peer each for alice and bob so there is
 * someone to claim and someone locked to their owner.
 */
async function setUp(browser: Browser): Promise<Table> {
	const fixture = await pwRequest.newContext({ baseURL: E2E });
	const res = await fixture.post('/api/dev/seed', {
		data: { phase: 'main_event', players: ['alice', 'bob', 'carol'], current_row: 3 },
	});
	expect(res.ok(), `seed failed: ${await res.text()}`).toBeTruthy();
	const seeded = await res.json();
	const gameID = seeded.game_id as number;
	track(gameID);
	await fixture.dispose();
	const ids = Object.fromEntries(
		(seeded.players as { id: number; display_name: string }[]).map((p) => [p.display_name, p.id]),
	);

	const [alice, bob, carol] = [await seat(browser, 'alice'), await seat(browser, 'bob'), await seat(browser, 'carol')];
	const peer = (who: Seat, name: string, note: string) =>
		who.ctx.request.post(`/api/dev/tables/${gameID}/assets`, {
			data: { asset_type: 'peer', name, marginalia: [note] },
		});
	expect((await peer(alice, 'Captain Vell', 'Owes the crown a ship.')).ok()).toBeTruthy();
	expect((await peer(bob, 'Brother Ansel', 'Speaks for the chapter house.')).ok()).toBeTruthy();
	return { gameID, ids, alice, bob, carol };
}

const form = (page: Page) => page.locator('.scene-setup');
const details = (page: Page) => page.locator('.scene-details');

/** A box's look as the browser computes it: no fill, and no border on any side. */
async function boxless(page: Page, selector: string) {
	return page
		.locator(selector)
		.first()
		.evaluate((el) => {
			const cs = getComputedStyle(el);
			return {
				background: cs.backgroundColor,
				borders: [cs.borderTopWidth, cs.borderRightWidth, cs.borderBottomWidth, cs.borderLeftWidth],
				shadow: cs.boxShadow,
			};
		});
}
const NO_BOX = { background: 'rgba(0, 0, 0, 0)', borders: ['0px', '0px', '0px', '0px'], shadow: 'none' };

/** Every control in `locator` is at least a finger tall. */
async function allAtLeast44(controls: ReturnType<Page['locator']>) {
	const heights = await controls.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)));
	expect(heights.length).toBeGreaterThan(0);
	for (const h of heights) expect(h).toBeGreaterThanOrEqual(44);
}

test('scene setup: the focus player fills it in; a watcher sees the same form, mirrored, with nothing of theirs to press', async ({
	browser,
}) => {
	const t = await setUp(browser);
	await Promise.all([t.alice, t.bob].map((s) => visitTable(s.page, t.gameID)));
	const { alice, bob } = t;

	// ── The step ──────────────────────────────────────────────────────────────
	await expect(stepHeading(alice.page)).toContainText('Your move', { timeout: 10_000 });
	await expect(stepHeading(alice.page)).toContainText('Set the scene');
	await expect(stepHeading(bob.page)).toContainText('Waiting on alice');
	await expect(stepHeading(bob.page)).toContainText('Set the scene');

	// ── Idea and groups: small headings and plain text, no box ───────────────
	// The seeded table has peers with notes, so an open row offers an idea drawn from them;
	// a watcher's copy shows the one the focus player is looking at, from their draft.
	for (const p of [alice.page, bob.page]) {
		await expect(form(p).getByRole('heading', { level: 3 })).toHaveText(
			['Scene idea', 'Where', 'When', 'Who else is here', 'The situation'],
			{ timeout: 10_000 },
		);
		await expect(form(p).locator('.idea:not(.ghost)')).toContainText('Set a scene');
		expect(await boxless(p, '.scene-setup .idea')).toEqual(NO_BOX);
		expect(await boxless(p, '.scene-setup .group')).toEqual(NO_BOX);
	}
	// The watcher reads the same idea as the focus player.
	await expect(form(bob.page).locator('.idea:not(.ghost)')).toHaveText(
		(await form(alice.page).locator('.idea:not(.ghost)').innerText()).trim(),
	);

	// ── The focus player: one main button, grey until a place, a time and a situation ─
	const begin = alice.page.getByRole('button', { name: 'Begin Scene' });
	await expect(begin).toBeDisabled();
	await expect(bob.page.getByRole('button', { name: 'Begin Scene' })).toBeDisabled(); // drawn greyed out, not dropped (round 16)

	const daysAlice = alice.page.getByRole('button', { name: 'Days later' });
	await daysAlice.click();
	await expect(daysAlice).toHaveAttribute('aria-pressed', 'true');
	await expect(begin).toBeDisabled(); // a time alone is not a scene

	// Chips and fields are a finger tall, the form fits the phone, and the six
	// chips sit three to a line (the squeeze the old container query was for).
	await allAtLeast44(form(alice.page).locator('.chips .chip'));
	await allAtLeast44(form(alice.page).locator('input[type="text"]'));
	await allAtLeast44(begin);
	const tops = await form(alice.page)
		.locator('.chips .chip')
		.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
	expect(new Set(tops).size, 'six chips wrap to two lines').toBe(2);
	expect(await form(alice.page).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);

	const place = alice.page.getByLabel('Another location');
	await place.fill('The Orangery');
	await expect(begin).toBeDisabled(); // a place and a time are not yet a scene: the situation is required too
	const situation = alice.page.getByLabel('The situation');
	await allAtLeast44(situation);
	await situation.fill('Rain on the orangery glass.');
	await expect(begin).toBeEnabled();

	// ── The watcher sees it live, every control greyed and inert ─────────────
	const daysBob = bob.page.getByRole('button', { name: 'Days later' });
	await expect(daysBob).toHaveAttribute('aria-pressed', 'true', { timeout: 10_000 });
	await expect(bob.page.getByLabel('Another location')).toHaveValue('The Orangery');
	await expect(bob.page.getByLabel('The situation')).toHaveValue('Rain on the orangery glass.');
	// Round 16: the copy is the focus player's own screen, so no control is natively disabled; copyGuard
	// marks each one inert (aria-disabled) and makes a text box readonly (scene_setup_copy.spec.ts pokes them).
	for (const field of ['Another location', 'Another time', 'The situation']) {
		await expect(bob.page.getByLabel(field)).toHaveAttribute('aria-disabled', 'true');
		await expect(bob.page.getByLabel(field)).toHaveAttribute('readonly', '');
	}
	for (const chip of await form(bob.page).locator('.chips .chip').all())
		await expect(chip).toHaveAttribute('aria-disabled', 'true');
	// (A card's checkbox draws aria-disabled="false" of its own and copyGuard leaves an attribute that is
	// already there, so it is not asserted here; that it does nothing when pressed is scene_setup_copy.spec.ts.)
	// The copy is muted as a whole (ruled 2026-12-08, accepting the faint words' lower contrast), and
	// alice's own form is not.
	// Measured through its ancestors: the fade sits on whichever box is the copy's child, here the
	// one the panel rises in (lib/motion/stepRise.ts).
	const solidity = (form: Element) => {
		let opacity = 1;
		for (let el: Element | null = form; el; el = el.parentElement) opacity *= Number(getComputedStyle(el).opacity);
		return opacity;
	};
	expect(await form(bob.page).evaluate(solidity)).toBeCloseTo(0.8);
	expect(await form(alice.page).evaluate(solidity)).toBe(1);

	// ── Picking a place and typing one are alternatives ──────────────────────
	// Alice's own holding is the first card under Where. Picking it clears the
	// typed place; the watcher's mirror follows.
	const aliceHolding = form(alice.page).getByRole('checkbox').first();
	await aliceHolding.click();
	await expect(aliceHolding).toHaveAttribute('aria-checked', 'true');
	await expect(place).toHaveValue('');
	await expect(bob.page.getByLabel('Another location')).toHaveValue('', { timeout: 10_000 });
	await expect(form(bob.page).getByRole('checkbox').first()).toHaveAttribute('aria-checked', 'true');

	// A time chip and a typed time are alternatives too.
	await alice.page.getByLabel('Another time').fill('Past midnight');
	await expect(daysAlice).toHaveAttribute('aria-pressed', 'false');
	await expect(bob.page.getByLabel('Another time')).toHaveValue('Past midnight', { timeout: 10_000 });
	await expect(daysBob).toHaveAttribute('aria-pressed', 'false');

	// ── The help row is the one thing a watcher can still press ──────────────
	const help = bob.page.getByRole('button', { name: 'How scenes work' });
	await expect(help).toBeEnabled();
	await help.click();
	await expect(help).toHaveAttribute('aria-expanded', 'true');
	await expect(bob.page.getByText('Need ideas?')).toBeVisible();

	// ── Begin: both players land on the scene ────────────────────────────────
	await begin.click();
	await expect(details(alice.page)).toBeVisible({ timeout: 10_000 });
	await expect(details(bob.page)).toBeVisible({ timeout: 10_000 });
	await expect(form(alice.page)).toHaveCount(0);
});

test('the opening scene asks for a time in words, not chips', async ({ browser }) => {
	const fixture = await pwRequest.newContext({ baseURL: E2E });
	const res = await fixture.post('/api/dev/seed', {
		data: { phase: 'main_event', players: ['alice', 'bob'], current_row: 1 },
	});
	expect(res.ok(), `seed failed: ${await res.text()}`).toBeTruthy();
	const gameID = (await res.json()).game_id as number;
	track(gameID);
	await fixture.dispose();

	const alice = await seat(browser, 'alice');
	await visitTable(alice.page, gameID);
	await expect(form(alice.page)).toBeVisible({ timeout: 10_000 });
	await expect(form(alice.page).locator('.chips .chip')).toHaveCount(0);
	const when = alice.page.getByLabel('When the scene opens');
	await expect(when).toHaveAttribute('placeholder', 'At night? At the coronation?');

	// The note is then required, since a place alone is not enough.
	const begin = alice.page.getByRole('button', { name: 'Begin Scene' });
	await alice.page.getByLabel('Another location').fill('The throne room');
	await expect(begin).toBeDisabled();
	await when.fill('At the coronation');
	await expect(begin).toBeDisabled(); // and so is the situation
	await alice.page.getByLabel('The situation').fill('The crown is not yet on the cushion.');
	await expect(begin).toBeEnabled();

	// Row 1 offers its two fixed ideas, as a plural heading, and no reroll: the record is empty.
	await expect(form(alice.page).getByRole('heading', { level: 3 }).first()).toHaveText('Scene ideas');
	// with an "or" between them, since they are alternatives.
	await expect(form(alice.page).locator('.idea:not(.ghost) p')).toHaveText([
		"Set a scene that shows what your character wants most, and why it's out of reach.",
		'or',
		'Set a scene of your character confronting someone who took something from them.',
	]);
	await expect(form(alice.page).getByRole('button', { name: 'Another scene idea' })).toHaveCount(0);
});

test('an open row rerolls its idea, and a watcher sees each one the focus player lands on', async ({ browser }) => {
	const t = await setUp(browser);
	await Promise.all([t.alice, t.bob].map((s) => visitTable(s.page, t.gameID)));
	const shown = (s: Seat) => form(s.page).locator('.idea:not(.ghost)');
	await expect(shown(t.alice)).toContainText('Set a scene', { timeout: 10_000 });
	const reroll = form(t.alice.page).getByRole('button', { name: 'Another scene idea' });
	await expect(reroll).toBeVisible();
	await allAtLeast44(reroll);
	// A watcher's copy draws the button too, grey and inert.
	await expect(form(t.bob.page).getByRole('button', { name: 'Another scene idea' })).toHaveAttribute(
		'aria-disabled',
		'true',
		{ timeout: 10_000 },
	);

	// The table has two notes (Captain Vell's and Brother Ansel's) and the seed's own peers: reroll
	// until the idea changes, then check the watcher follows it. Nothing is stored on the scene.
	const first = (await shown(t.alice).innerText()).trim();
	let next = first;
	for (let i = 0; i < 20 && next === first; i++) {
		await reroll.click();
		next = (await shown(t.alice).innerText()).trim();
	}
	expect(next).not.toBe(first);
	await expect(shown(t.bob)).toHaveText(next, { timeout: 10_000 });
});

/** Starts the scene the details tests share: a place nobody owns, a time, alice's Captain Vell (nobody plays
 *  him) and bob's Brother Ansel (his own, so bob plays him). */
async function startScene(t: Table) {
	const assets = await sa.listAssets(t.alice.ctx.request, t.gameID);
	const vell = assets.find((a) => a.name === 'Captain Vell')!;
	const ansel = assets.find((a) => a.name === 'Brother Ansel')!;
	const started = await t.alice.ctx.request.post(`/api/tables/${t.gameID}/scenes`, {
		data: {
			situation: 'A quiet moment before the storm.',
			location_custom: 'The Orangery',
			time_elapsed: 'days',
			present_peer_ids: [vell.id, ansel.id],
		},
	});
	expect(started.status(), `start scene: ${await started.text()}`).toBe(201);
	const scene = (await (await t.alice.ctx.request.get(`/api/tables/${t.gameID}/scenes/active`)).json()).scene;
	return { vell, ansel, sceneID: scene.id as number };
}

const chatOf = (page: Page) => page.getByRole('complementary', { name: 'Chat' });
const speakingAs = (chat: ReturnType<typeof chatOf>) => chat.getByRole('button', { name: /Speaking as/ });
const claimPart = (chat: ReturnType<typeof chatOf>) => chat.locator('.persona-menu .persona-part');

test('scene details: one scene for all, each with their own buttons below it; the focus player ends it with a line', async ({
	browser,
}) => {
	const t = await setUp(browser);
	const { alice, bob, carol } = t;
	const { vell, sceneID } = await startScene(t);
	await Promise.all([alice, bob, carol].map((s) => visitTable(s.page, t.gameID)));

	// ── The scene, as alice (focus) ──────────────────────────────────────────
	await expect(stepHeading(alice.page)).toContainText('Waiting on bob and carol', { timeout: 10_000 });
	await expect(stepHeading(alice.page)).toContainText('The scene');
	const aliceScene = details(alice.page);
	await expect(aliceScene).toBeVisible();
	// The sentence: the time, AT and the place (a typed place has no card, so its name), WITH and the
	// cards, then who sets the scene and the situation. No Focus line, no Prompt group.
	await expect(aliceScene.locator('.when')).toHaveText('Days later');
	await expect(aliceScene.locator('.custom-place')).toHaveText('The Orangery');
	await expect(aliceScene.getByRole('heading', { level: 3 })).toHaveText(['At', 'With']);
	await expect(aliceScene.locator('.quoted-text')).toContainText('alice sets the scene');
	await expect(aliceScene.locator('.quoted-text')).toContainText('A quiet moment before the storm.');
	await expect(aliceScene).not.toContainText('Focus:');
	// Captain Vell is nobody's yet; alice cannot claim, and nothing in Play can.
	await expect(aliceScene.getByText('Not claimed in chat yet')).toBeVisible();
	await expect(aliceScene.getByRole('button', { name: 'Claim a character' })).toHaveCount(0);
	// No box of its own: the only boxes are the cards, the field and the button.
	expect(await boxless(alice.page, '.scene-details')).toEqual(NO_BOX);
	expect(await boxless(alice.page, '.scene-details .sentence')).toEqual(NO_BOX);
	// The game waits on the others, so neither of her buttons is filled, and End Scene is greyed out
	// until the Public Record has a line.
	const end = aliceScene.getByRole('button', { name: 'End Scene' });
	await expect(end).toBeDisabled();
	await allAtLeast44(end);
	await expect(aliceScene.locator('.action-btn.primary')).toHaveCount(0);
	await expect(aliceScene.locator('.ending .step-heading')).toContainText('When you’re satisfied');
	await expect(aliceScene.locator('.ending .step-heading')).toContainText('End the scene');
	const line = aliceScene.getByRole('textbox', { name: 'A summary for the Public Record' });
	await expect(line).toHaveAttribute('maxlength', '75');

	// ── Bob plays his Brother Ansel; carol has nobody and Captain Vell is free ─
	for (const s of [bob, carol]) {
		await expect(stepHeading(s.page)).toContainText('Your move');
		await expect(details(s.page).locator('.quoted-text')).toContainText('A quiet moment before the storm.');
		await expect(s.page.locator('[data-watching="true"] .scene-details')).toHaveCount(0);
		await expect(details(s.page).locator('.ending')).toHaveCount(0);
		await allAtLeast44(details(s.page).locator('.moves .action-btn'));
		// The two share a line.
		const tops = await details(s.page)
			.locator('.moves .action-btn')
			.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
		expect(new Set(tops).size).toBe(1);
	}
	await expect(details(bob.page).getByText('Played by you')).toBeVisible();
	await expect(details(bob.page).getByText('alice decides when the scene ends.')).toBeVisible();
	await expect(details(carol.page).getByRole('button', { name: 'Claim a character' })).toBeVisible();

	// ── Both say they are finished: the move is alice's, and End Scene is the filled button ─
	await details(carol.page).getByRole('button', { name: 'Sit this one out' }).click();
	await details(bob.page).getByRole('button', { name: 'Nothing to add' }).click();
	await expect(details(bob.page).getByRole('button', { name: 'Nothing to add ✓ (tap to undo)' })).toBeVisible();
	await expect(stepHeading(alice.page)).toContainText('Your move', { timeout: 10_000 });
	// The press is said on bob's card, on alice's screen and on his own ("you"); no line under End Scene.
	await expect(aliceScene.locator('.played-note', { hasText: 'Played by bob · nothing to add' })).toBeVisible();
	await expect(details(bob.page).locator('.played-note', { hasText: 'Played by you · nothing to add' })).toBeVisible();
	await expect(aliceScene.locator('.ending')).not.toContainText('nothing to add.');
	await expect(aliceScene.locator('.action-btn.primary')).toHaveText('End Scene');
	await expect(stepHeading(bob.page)).toContainText('Waiting on alice');

	// Bob taps again: the press ends, and the words go from alice's screen. Then he presses once more.
	await details(bob.page).getByRole('button', { name: 'Nothing to add ✓ (tap to undo)' }).click();
	await expect(aliceScene.locator('.played-note', { hasText: 'nothing to add' })).toHaveCount(0, { timeout: 10_000 });
	await details(bob.page).getByRole('button', { name: 'Nothing to add', exact: true }).click();
	await expect(aliceScene.locator('.played-note', { hasText: 'Played by bob · nothing to add' })).toBeVisible({
		timeout: 10_000,
	});

	// ── "Claim a character" leads to the chat with the list showing; once it is claimed, a player
	//    without one only watches: alice's screen, faded and still ─
	await details(carol.page).getByRole('button', { name: 'Sit this one out ✓ (tap to undo)' }).click();
	await details(carol.page).getByRole('button', { name: 'Claim a character' }).click();
	await expect(claimPart(chatOf(carol.page))).toBeVisible();
	await carol.page.keyboard.press('Escape');
	await openPane(carol.page, 'Play');

	const claimed = await bob.ctx.request.post(`/api/tables/${t.gameID}/scenes/${sceneID}/claim-peer`, {
		data: { peer_asset_id: vell.id },
	});
	expect(claimed.ok(), `claim: ${await claimed.text()}`).toBeTruthy();
	await expect(carol.page.locator('[data-watching="true"] .scene-details')).toHaveCount(1, { timeout: 10_000 });
	const copy = details(carol.page);
	await expect(copy.getByRole('textbox', { name: 'A summary for the Public Record' })).toBeDisabled();
	await expect(copy.getByRole('button', { name: 'End Scene' })).toBeDisabled();
	await expect(copy.getByRole('button', { name: 'Reply in chat' })).toHaveAttribute('aria-disabled', 'true');
	const gold = (page: Page) =>
		details(page)
			.locator('.when')
			.evaluate((el) => getComputedStyle(el).color);
	expect(await gold(carol.page)).toBe(await gold(alice.page));
	expect((await fadeOf(copy.locator('.when'))).filter).toBe('grayscale(0.3)');
	expect((await fadeOf(details(alice.page).locator('.when'))).filter).toBe('none');
	await expectFadeSound(carol.page);

	// ── Alice ends the scene with a line: the panel goes for everyone, the line is the record ─
	// A full-length line (75 characters, the cap): it must fit the record's two lines.
	const record = 'Ysolde learns the missing grain went north, and that Ott knew it all along.';
	await line.fill(record);
	await expect(end).toBeEnabled();
	await end.click();
	for (const s of [alice, bob, carol]) await expect(details(s.page)).toHaveCount(0, { timeout: 10_000 });
	await openPane(carol.page, 'Public Record');
	await expect(carol.page.getByRole('complementary', { name: 'Public Record' })).toContainText(record, {
		timeout: 10_000,
	});
});

test('claiming in chat: the speaker list offers the peers nobody plays; the pick claims them and the box speaks as them', async ({
	browser,
}) => {
	const t = await setUp(browser);
	const { alice, bob, carol } = t;
	await startScene(t);
	await Promise.all([alice, bob, carol].map((s) => visitTable(s.page, t.gameID)));
	for (const s of [alice, bob, carol]) await openPane(s.page, 'Chat');

	// The focus player can't claim: her list has no such part (she may not even have a list).
	await expect(chatOf(alice.page)).toBeVisible();
	if (await speakingAs(chatOf(alice.page)).count()) {
		await speakingAs(chatOf(alice.page)).click();
		await expect(claimPart(chatOf(alice.page))).toHaveCount(0);
	}

	// Before the claim, carol may pick him: her list is there, and her Play says nobody has him.
	await expect(speakingAs(chatOf(carol.page))).toBeVisible();
	await expect(details(carol.page).getByText('Not claimed in chat yet')).toHaveCount(1);

	// Bob's list gains CLAIM AND SPEAK AS, holding Captain Vell, in a 44px option.
	const bobChat = chatOf(bob.page);
	await speakingAs(bobChat).click();
	await expect(claimPart(bobChat)).toHaveText('Claim and speak as');
	const option = bobChat.locator('.persona-menu').getByRole('option', { name: /Captain Vell/ });
	await expect(option).toBeVisible();
	await allAtLeast44(option);
	await option.click();

	// The list shuts, and the box now speaks as him; the feed says so, with the scene's mark and the log's names.
	await expect(bobChat.getByRole('listbox')).toHaveCount(0);
	await expect(speakingAs(bobChat)).toHaveAccessibleName('Speaking as Captain Vell');
	const claimed = bobChat.locator('.log[data-code="scene.peer_claimed"]');
	await expect(claimed).toHaveCount(1, { timeout: 10_000 });
	await expect(claimed).toContainText('bob now plays Captain Vell');
	await expect(claimed.locator('svg')).toHaveCount(1);
	// Everyone sees it in Play, and carol's list no longer offers him.
	await expect(details(alice.page).getByText('Played by bob')).toHaveCount(2, { timeout: 10_000 });
	await expect(details(carol.page).getByText('Played by bob')).toHaveCount(2, { timeout: 10_000 });
	await expect(details(carol.page).getByText('Not claimed in chat yet')).toHaveCount(0);
	await expect(speakingAs(chatOf(carol.page))).toHaveCount(0);
	// And Play leaves bob nothing to claim.
	await expect(details(bob.page).getByText('Played by you')).toHaveCount(2);
	// (His Play pane is behind Chat, where a lookup by role finds nothing whatever is there.)
	await expect(details(bob.page).locator('button', { hasText: 'Claim a character' })).toHaveCount(0);
});

test('claiming in chat: a message sent before the peer list catches up is spoken as the claimed peer', async ({
	browser,
}) => {
	const t = await setUp(browser);
	const { bob } = t;
	const { vell } = await startScene(t);
	// From the tap on, bob's tab hears nothing over its socket, as when the server's answer to the claim
	// beats the update that changes the scene's peer list.
	let hears = true;
	await bob.page.routeWebSocket(/\/ws(\?.*)?$/, (socket) => {
		const server = socket.connectToServer();
		server.onMessage((m) => {
			if (hears) socket.send(m);
		});
	});
	await visitTable(bob.page, t.gameID);
	await openPane(bob.page, 'Chat');
	const chat = chatOf(bob.page);

	await speakingAs(chat).click();
	const option = chat.locator('.persona-menu').getByRole('option', { name: /Captain Vell/ });
	await expect(option).toBeVisible();
	hears = false;
	await option.click();
	await expect(speakingAs(chat)).toHaveAccessibleName('Speaking as Captain Vell');

	const box = chat.getByRole('textbox', { name: 'Message' });
	await box.fill('Steady on.');
	const sent = bob.page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith(`/${t.gameID}/posts`));
	await box.press('Enter');
	expect((await sent).postDataJSON().speaking_as_asset_id).toBe(vell.id);
});

test('claiming in chat: when two players claim the same peer, the one who loses sees why and their box stays as it was', async ({
	browser,
}) => {
	const t = await setUp(browser);
	const { alice, bob, carol } = t;
	const { vell, sceneID } = await startScene(t);
	await Promise.all([alice, bob, carol].map((s) => visitTable(s.page, t.gameID)));
	await openPane(carol.page, 'Chat');
	const carolChat = chatOf(carol.page);

	await speakingAs(carolChat).click();
	const option = carolChat.locator('.persona-menu').getByRole('option', { name: /Captain Vell/ });
	await expect(option).toBeVisible();
	// Bob's claim lands between carol's tap and the server reading it, so her tap is the loser.
	await carol.page.route(`**/scenes/${sceneID}/claim-peer`, async (route) => {
		const won = await bob.ctx.request.post(`/api/tables/${t.gameID}/scenes/${sceneID}/claim-peer`, {
			data: { peer_asset_id: vell.id },
		});
		expect(won.ok(), `bob's claim: ${await won.text()}`).toBeTruthy();
		await route.continue();
	});
	expectFailedRequest({ status: 409, path: /\/api\/tables\/\d+\/scenes\/\d+\/claim-peer$/ });
	await option.click();

	await expect(carolChat.locator('.error-text')).toContainText('Someone else just claimed them.', {
		timeout: 10_000,
	});
	// What the tap changed before the refusal: nothing. She still speaks as herself, and the one claim
	// in the feed is bob's.
	await expect(carolChat.getByRole('button', { name: 'Speaking as Captain Vell' })).toHaveCount(0);
	await expect(carolChat.getByRole('button', { name: /Speaking as/ })).toHaveCount(0); // nothing left to choose
	await expect(carolChat.locator('.log[data-code="scene.peer_claimed"]')).toHaveCount(1);
	await expect(carolChat.locator('.log[data-code="scene.peer_claimed"]')).toContainText('bob now plays');
});

test("the follow-up scene after a plan offers the plan's prompt as its idea, and stores none", async ({ browser }) => {
	// Alice's Seek Answers, played out over the API: ranked first on knowledge, so
	// the difficulty is low and a make is reachable; the forced roll makes it.
	const opened2: BrowserContext[] = [];
	const t = await sa.setUp(browser, track, opened2, [0, 1, 2]);
	try {
		const api = t.alice.ctx.request;
		const cast = await api.post(`/api/plans/${t.planID}/seek-cast-roll`, {
			data: { research: 'By candlelight.', learned: 'I read the ledgers by candlelight.' },
		});
		expect(cast.ok(), `cast: ${await cast.text()}`).toBeTruthy();
		const roll = (await cast.json()).roll as sa.RollRow;
		await sa.forceRoll(api, roll.id, { outcome: 'make' });
		const resolved = await sa.activeRoll(api, t.gameID).catch(() => null);
		const picks = resolved?.result ?? roll.difficulty;
		const choice = await api.post(`/api/plans/${t.planID}/make-choice`, {
			data: { result: 'make', choices: Array(picks).fill('declare_truth') },
		});
		expect(choice.ok(), `make-choice: ${await choice.text()}`).toBeTruthy();
		for (let i = 0; i < picks; i++) {
			const truth = await api.post(`/api/plans/${t.planID}/declare-truth`, { data: { text: `A truth, ${i + 1}.` } });
			expect(truth.ok(), `declare-truth: ${await truth.text()}`).toBeTruthy();
		}
		expect(await sa.planStatus(api, t.planID)).toBe('resolved');

		await sa.openTables(t);
		const prompt = 'Set a scene of your character learning something new.';

		// The form, as alice and as a watcher: the plan's follow prompt is the scene idea, as plain
		// text, with no reroll.
		for (const s of [t.alice, t.bob]) {
			await expect(form(s.page)).toBeVisible({ timeout: 10_000 });
			await expect(form(s.page).locator('.idea:not(.ghost)')).toHaveText(prompt, { timeout: 10_000 });
			expect(await boxless(s.page, '.scene-setup .idea')).toEqual(NO_BOX);
			await expect(form(s.page).getByRole('button', { name: 'Another scene idea' })).toHaveCount(0);
		}

		// The scene, once started, stores no prompt: ideas only inspire.
		const started = await api.post(`/api/tables/${t.gameID}/scenes`, {
			data: {
				situation: 'Ledgers, and a lamp burning low.',
				location_custom: 'The harbour office at dusk',
				time_elapsed: 'hours',
				present_peer_ids: [],
			},
		});
		expect(started.status(), `start scene: ${await started.text()}`).toBe(201);
		for (const s of [t.alice, t.bob]) await expect(details(s.page)).toBeVisible({ timeout: 10_000 });
		const { scene } = await (await api.get(`/api/tables/${t.gameID}/scenes/active`)).json();
		expect(scene.prompt, 'the started scene keeps none').toBe('');
	} finally {
		for (const c of opened2) await c.close().catch(() => {});
	}
});
