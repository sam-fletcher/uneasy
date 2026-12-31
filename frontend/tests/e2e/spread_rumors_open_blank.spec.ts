import { test, expect } from './fixtures';
import { cleanupGameAfterEach, visitTable, reloadTable } from './helpers';
import { seedWarGame, runScene, assetsOf, closeContextsAfterEach } from './helpers/make_war';

// Spread Rumors preparation writes the rumor "At the roll" (the default, no box) or "Now, as a
// secret" (owner, 2026-12-31). "At the roll" must send no words, even ones typed under the other
// chip: they would be posted to the table from a box nobody can see. Restored secret words come
// back under the secret chip. Driven on a phone, as alice (preparing) and carol (watching).
// Set SHOTS=<dir> to keep 375px screenshots of each step.

const track = cleanupGameAfterEach();
closeContextsAfterEach();

const PHONE = { width: 375, height: 2200 };
const shots = process.env.SHOTS;

test('"At the roll" sends no rumor, the rumor is stated at the pre-roll, and typed secret words are kept', async ({
	browser,
}) => {
	const g = await seedWarGame(browser, PHONE);
	track(g.gameID);
	await runScene(g);

	const alice = await g.ctx.alice.newPage();
	const carol = await g.ctx.carol.newPage();
	await visitTable(alice, g.gameID);
	await visitTable(carol, g.gameID);

	await alice.getByText('Spread Rumors', { exact: true }).click();
	// Nobody is picked for her: the players are there, none pressed, and no assets yet.
	const owner = (name: string) => alice.locator('.plan-form-fieldset').getByRole('button', { name, exact: true });
	const assetRows = alice.locator('.plan-form-fieldset .difficulty-row');
	await expect(owner('bob')).toBeVisible();
	await expect(alice.locator('.plan-form-fieldset .player-chips .chip[aria-pressed="true"]')).toHaveCount(0);
	await expect(assetRows).toHaveCount(0);
	// A second tap on a player undoes the pick, assets and all.
	await owner('bob').click();
	await expect(assetRows.first()).toBeVisible();
	await owner('bob').click();
	await expect(owner('bob')).toHaveAttribute('aria-pressed', 'false');
	await expect(assetRows).toHaveCount(0);
	await owner('bob').click();
	await alice.locator('.difficulty-row', { hasText: "bob's holding" }).click();

	const prepare = alice.getByRole('button', { name: 'Prepare to Spread Rumors' });
	const chip = (name: string) => alice.getByRole('button', { name, exact: true });
	const rumorBox = alice.getByRole('textbox', { name: 'Rumor', exact: true });
	// "At the roll": nothing to write, so nothing stops her.
	await expect(chip('At the roll')).toHaveAttribute('aria-pressed', 'true');
	await expect(prepare).toBeEnabled();
	await expect(rumorBox).toHaveCount(0);
	// The watcher's mirror is fed by a draft sent shortly after a change: wait for it to show.
	await expect(carol.locator('.difficulty-row', { hasText: "bob's holding" })).toHaveAttribute('aria-pressed', 'true', {
		timeout: 10_000,
	});
	if (shots) {
		await alice.screenshot({ path: `${shots}/rumor-prep-at-the-roll-alice.png`, fullPage: true });
		await carol.screenshot({ path: `${shots}/rumor-prep-at-the-roll-carol.png`, fullPage: true });
	}

	// Secret: the words are required, so the button waits for them (and for a holder).
	await chip('Now, as a secret').click();
	await expect(prepare).toBeDisabled();
	await alice.getByRole('checkbox', { name: "alice's artifact" }).click();
	await expect(prepare).toBeDisabled();
	await rumorBox.fill('She waters her wine.');
	await expect(prepare).toBeEnabled();
	if (shots) await alice.screenshot({ path: `${shots}/rumor-prep-secret-alice.png`, fullPage: true });

	// After a reload the words come back under the secret chip, never "At the roll".
	await reloadTable(alice);
	await alice.getByText('Spread Rumors', { exact: true }).click();
	await expect(chip('Now, as a secret')).toHaveAttribute('aria-pressed', 'true');
	await expect(rumorBox).toHaveValue('She waters her wine.');
	await owner('bob').click();
	await alice.locator('.difficulty-row', { hasText: "bob's holding" }).click();
	await alice.getByRole('checkbox', { name: "alice's artifact" }).click();

	// Switching away and back keeps them; preparing "At the roll" sends neither them nor a holder.
	await chip('At the roll').click();
	await expect(rumorBox).toHaveCount(0);
	await chip('Now, as a secret').click();
	await expect(rumorBox).toHaveValue('She waters her wine.');
	await chip('At the roll').click();
	await expect(prepare).toBeEnabled();
	// Wait for the prepare POST itself, not for the plan to show up in the list. The plan commits
	// before the request finishes: the handler then passes the focus (and, with nothing pending on
	// the row, advances it) from the row it read. A dev advance-row that lands in that gap jumps
	// the row, and the pass then advances it once more, past the plan, which stays pending on a row
	// that is over (the pre-roll never opens). The response arrives after that tail has run.
	const prepared = alice.waitForResponse(
		(res) => res.request().method() === 'POST' && res.url().endsWith(`/api/tables/${g.gameID}/prepare-plan`),
	);
	await prepare.click();
	const preparedRes = await prepared;
	const sent = preparedRes.request().postDataJSON() as Record<string, unknown>;
	expect(sent.preparation_notes).toBe('');
	expect(sent).not.toHaveProperty('secret_asset_id');
	expect(preparedRes.status(), `prepare-plan failed: ${await preparedRes.text()}`).toBe(201);
	const { plan } = (await preparedRes.json()) as { plan: { id: number; plan_type: string } };
	expect(plan.plan_type).toBe('spread_rumors');
	await expect(alice.getByText('Prepare to Spread Rumors')).toHaveCount(0, { timeout: 10_000 });

	// Fast-forward to its resolution: the pre-roll opens with the rumor field empty.
	const adv = await g.ctx.alice.request.post('/api/dev/advance-row', { data: { plan_id: plan.id } });
	expect(adv.ok(), `advance-row failed: ${await adv.text()}`).toBeTruthy();
	await reloadTable(alice);
	await reloadTable(carol);
	const rumorField = alice.getByRole('textbox', { name: 'The rumor', exact: true });
	const how = alice.getByRole('textbox', { name: 'How you are spreading it', exact: true });
	const cast = alice.getByRole('button', { name: 'Post & open the roll' });
	await expect(rumorField).toHaveValue('');
	await expect(alice.getByText('State the rumor you plan to spread')).toBeVisible();
	await expect(alice.getByText('You can edit your draft.'), 'there is no draft to edit').toHaveCount(0);
	await how.fill('Over every tavern table.');
	await expect(cast, 'the rumor is still required before the roll').toBeDisabled();
	if (shots) {
		await alice.screenshot({ path: `${shots}/rumor-preroll-blank-alice.png`, fullPage: true });
		await carol.screenshot({ path: `${shots}/rumor-preroll-blank-carol.png`, fullPage: true });
	}
	await rumorField.fill('The Duchess waters her wine.');
	await expect(cast).toBeEnabled();
	await cast.click();
	await expect(alice.getByText('The Duchess waters her wine.').first()).toBeVisible({ timeout: 10_000 });
});

// The server still takes an open rumor's words: plans already prepared that way, and tabs on an
// older build, send them, and the pre-roll still starts from them.
test('an open rumor sent with its words is accepted, and the pre-roll starts from them', async ({ browser }) => {
	const g = await seedWarGame(browser, PHONE);
	track(g.gameID);
	await runScene(g);
	const alice = await g.ctx.alice.newPage();
	await visitTable(alice, g.gameID);
	const target = (await assetsOf(g)).find((a) => a.name === "bob's holding")!;
	const res = await g.ctx.alice.request.post(`/api/tables/${g.gameID}/prepare-plan`, {
		data: { plan_type: 'spread_rumors', target_asset_id: target.id, preparation_notes: 'He sells the grain twice.' },
	});
	expect(res.status(), `prepare-plan failed: ${await res.text()}`).toBe(201);
	const { plan } = (await res.json()) as { plan: { id: number } };
	const adv = await g.ctx.alice.request.post('/api/dev/advance-row', { data: { plan_id: plan.id } });
	expect(adv.ok(), `advance-row failed: ${await adv.text()}`).toBeTruthy();
	await reloadTable(alice);
	await expect(alice.getByRole('textbox', { name: 'The rumor', exact: true })).toHaveValue('He sells the grain twice.');
	await expect(alice.getByText('You can edit your draft.')).toBeVisible();
});

// A secret rumor's words reach the box only through the preparer's own fetch of the secret.
test("a secret rumor's pre-roll offers the draft to the preparer, and to no watcher", async ({ browser }) => {
	const g = await seedWarGame(browser, PHONE);
	track(g.gameID);
	await runScene(g);
	const alice = await g.ctx.alice.newPage();
	const carol = await g.ctx.carol.newPage();
	await visitTable(alice, g.gameID);
	await visitTable(carol, g.gameID);
	const assets = await assetsOf(g);
	const target = assets.find((a) => a.name === "bob's holding")!;
	const holder = assets.find((a) => a.name === "alice's artifact")!;
	const res = await g.ctx.alice.request.post(`/api/tables/${g.gameID}/prepare-plan`, {
		data: {
			plan_type: 'spread_rumors',
			target_asset_id: target.id,
			preparation_notes: 'He keeps a second ledger.',
			secret_asset_id: holder.id,
		},
	});
	expect(res.status(), `prepare-plan failed: ${await res.text()}`).toBe(201);
	const { plan } = (await res.json()) as { plan: { id: number } };
	const adv = await g.ctx.alice.request.post('/api/dev/advance-row', { data: { plan_id: plan.id } });
	expect(adv.ok(), `advance-row failed: ${await adv.text()}`).toBeTruthy();
	await reloadTable(alice);
	await reloadTable(carol);
	const box = (p: typeof alice) => p.getByRole('textbox', { name: 'The rumor', exact: true });
	await expect(box(alice)).toHaveValue('He keeps a second ledger.');
	await expect(alice.getByText('You can edit your draft.')).toBeVisible();
	await expect(box(carol)).toHaveValue('');
	await expect(carol.getByText('You can edit your draft.'), "a copy's box is empty").toHaveCount(0);
});
