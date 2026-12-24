import { test, expect, type BrowserContext } from './fixtures';
import { cleanupGameAfterEach, visitTable } from './helpers';
import * as sa from './helpers/seek_answers';
import { expectFadeSound } from './helpers/fadeAudit';

// The dice roll's footer after the board of 2026-12-04 ("Done, but you can still change it"): the green
// "Ready ✓ (tap to add dice)", the roller's "Ready" that becomes "Roll" only for the last Ready, and a
// grey copy of the first waitee for a player with no dice left, with the roll's list saying why. The
// words and the copy's switching are read from each player's own page; the setup goes over the API.
//
// Seek Answers is only the vehicle: it is a plan with a roll everyone is in.

const track = cleanupGameAfterEach();
const opened: BrowserContext[] = [];
test.afterEach(async () => {
	for (const c of opened.splice(0)) await c.close().catch(() => {});
});

const GREEN = 'Ready ✓ (tap to add dice)';

test("a player with no dice left watches the first waitee's grey copy, which moves on live, and the list says why", async ({
	browser,
}) => {
	const t = await sa.setUp(browser, track, opened, [0, 1, 2]);
	await sa.openTables(t);
	const { alice, bob, carol } = t;
	const roll = await sa.castFromUI(t, 'I have learned the holdfast sits on an old smugglers road.');
	expect((await alice.ctx.request.post(`/api/rolls/${roll.id}/skip-vote`)).ok()).toBeTruthy();

	// carol interferes with every asset she holds, so nothing is left to add.
	const mine = (await sa.listAssets(carol.ctx.request, t.gameID)).filter(
		(a) => a.owner_id === t.ids.carol && !a.is_destroyed,
	);
	expect(mine.length).toBeGreaterThan(0);
	expect(
		(await carol.ctx.request.post(`/api/rolls/${roll.id}/intent`, { data: { intent: 'interfere' } })).ok(),
	).toBeTruthy();
	for (const a of mine) {
		const res = await carol.ctx.request.post(`/api/rolls/${roll.id}/leverage`, { data: { asset_id: a.id } });
		expect(res.ok(), await res.text()).toBeTruthy();
	}

	const region = (p: typeof alice.page) => p.getByRole('region', { name: 'Dice roll' });
	const mainBtn = (p: typeof alice.page) => region(p).locator('.step-actions .action-btn.primary');

	// ── carol: a grey copy, no green, no sentence of her own, and the list says why ───────────────
	await expect(region(carol.page).locator('xpath=..')).toHaveAttribute('data-watching', 'true', { timeout: 10_000 });
	await expect(region(carol.page)).toContainText('carol · interfere · no dice left');
	await expect(region(carol.page)).not.toContainText('Ready ✓');
	await expect(region(carol.page)).not.toContainText('nothing left to add');
	await expect(region(carol.page)).not.toContainText('ready automatically');
	await expectFadeSound(carol.page);
	// It is alice's screen (the first waitee: the roller), drawn as alice, and nothing on it presses.
	await expect(mainBtn(carol.page)).toHaveText('Ready');
	await expect(mainBtn(carol.page)).toHaveAttribute('aria-disabled', 'true');
	// everyone's list says the same, the roller's own included
	await expect(region(alice.page)).toContainText('carol · interfere · no dice left');
	await expect(region(bob.page)).toContainText('carol · interfere · no dice left');

	// ── alice and bob keep their own live screens; alice (the roller) reads "Ready", not "Roll" ────
	await expect(region(alice.page).locator('xpath=..')).toHaveAttribute('data-watching', 'false');
	await expect(mainBtn(alice.page)).toHaveText('Ready');

	// ── alice readies: the green, and carol's copy moves to bob, live ─────────────────────────────
	await mainBtn(alice.page).click();
	const green = region(alice.page).getByRole('button', { name: GREEN });
	await expect(green).toBeVisible();
	await expect(green).toHaveClass(/done-btn/);
	await expect(region(alice.page)).not.toContainText('Unready');
	// bob is now the first waitee: carol's copy is bob's screen (a side still to pick), not alice's.
	await expect(region(carol.page).getByRole('button', { name: 'Aid', exact: true })).toBeVisible();
	await expect(region(carol.page).getByRole('button', { name: 'Aid', exact: true })).toHaveAttribute(
		'aria-disabled',
		'true',
	);

	// ── bob is the last to ready: the line sits right under his button, and says "Pass" ────────────
	await expect(region(bob.page).getByText('Readying now rolls the dice.')).toBeVisible();
	// ... and alice reopens: a tap on the green puts her back to owing, and carol's copy may move again.
	await green.click();
	await expect(mainBtn(alice.page)).toHaveText('Ready');
	await expect(region(alice.page).getByRole('button', { name: GREEN })).toHaveCount(0);
});

test("the roller's Ready becomes Roll when it would roll, and flips back when another reopens", async ({ browser }) => {
	const t = await sa.setUp(browser, track, opened, [0, 1, 2]);
	await sa.openTables(t);
	const { alice, bob, carol } = t;
	const roll = await sa.castFromUI(t, 'I have learned the holdfast sits on an old smugglers road.');
	expect((await alice.ctx.request.post(`/api/rolls/${roll.id}/skip-vote`)).ok()).toBeTruthy();
	const region = (p: typeof alice.page) => p.getByRole('region', { name: 'Dice roll' });
	const mainBtn = (p: typeof alice.page) => region(p).locator('.step-actions .action-btn.primary');

	await expect(mainBtn(alice.page)).toHaveText('Ready');
	// bob passes (his Ready); carol still owes, so alice's is still only a Ready
	await bob.page.getByRole('button', { name: 'Pass', exact: true }).click();
	await expect(region(bob.page).getByRole('button', { name: GREEN })).toBeVisible();
	await expect(mainBtn(alice.page)).toHaveText('Ready');
	// carol passes: now alice's is the last Ready, so the roller's button says Roll, with no extra line
	await carol.page.getByRole('button', { name: 'Pass', exact: true }).click();
	await expect(mainBtn(alice.page)).toHaveText('Roll');
	await expect(region(alice.page)).not.toContainText('Readying now rolls the dice.');
	// carol taps the green to add dice: alice goes back to a Ready, live
	await region(carol.page).getByRole('button', { name: GREEN }).click();
	await expect(mainBtn(alice.page)).toHaveText('Ready');
	await carol.page.getByRole('button', { name: 'Pass', exact: true }).click();
	await expect(mainBtn(alice.page)).toHaveText('Roll');

	// The last Ready still rolls: the server's rule is unchanged.
	await mainBtn(alice.page).click();
	await expect(region(alice.page)).toHaveCount(0, { timeout: 10_000 }); // the roll is a finished line now
	const done = await sa.activeRoll(alice.ctx.request, t.gameID).catch(() => null);
	expect(done === null || done.outcome != null).toBeTruthy();
});

// The broadcast of a vote carries no value (hidden ballot), so the page that voted has to keep its
// own from the answer. It used to read a missing value as "easier".
test('a voter is shown the vote they cast, and a page that did not send it only that they voted', async ({
	browser,
}) => {
	const t = await sa.setUp(browser, track, opened, [0, 1, 2]);
	await sa.openTables(t);
	const { alice, bob } = t;
	const roll = await sa.castFromUI(t, 'I have learned the holdfast sits on an old smugglers road.');
	expect((await alice.ctx.request.post(`/api/rolls/${roll.id}/call-vote`)).ok()).toBeTruthy();
	const other = await bob.ctx.newPage(); // bob again, on a page that sends nothing
	await visitTable(other, t.gameID);

	const harder = bob.page.getByRole('button', { name: 'Harder (+1)' });
	await harder.click();

	await expect(bob.page.getByText('You voted +1 (harder).')).toBeVisible();
	await expect(harder).toHaveAttribute('aria-pressed', 'true');
	await expect(other.getByText('You voted.')).toBeVisible();
	await expect(other.getByText(/\((easier|harder)\)/)).toHaveCount(0);
});
