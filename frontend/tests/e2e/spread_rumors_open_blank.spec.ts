import { test, expect } from './fixtures';
import { cleanupGameAfterEach, visitTable, reloadTable } from './helpers';
import { seedWarGame, runScene, closeContextsAfterEach } from './helpers/make_war';

// An open rumor may be left unwritten at preparation (book p.59: the text is asked for then only
// "if you'd like to keep it secret"); it is stated at the pre-roll, which still needs it. A secret
// rumor always has words, so its form still waits for them. Driven on a phone, as alice (preparing)
// and carol (watching). Set SHOTS=<dir> to keep 375px screenshots of each step.

const track = cleanupGameAfterEach();
closeContextsAfterEach();

const PHONE = { width: 375, height: 2200 };
const shots = process.env.SHOTS;

test('an open rumor is prepared blank and stated at the pre-roll; a secret one still needs its text', async ({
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
	await expect(alice.locator('.plan-form-fieldset .chip[aria-pressed="true"]')).toHaveCount(0);
	await expect(assetRows).toHaveCount(0);
	// A second tap on a player undoes the pick, assets and all.
	await owner('bob').click();
	await expect(assetRows.first()).toBeVisible();
	await owner('bob').click();
	await expect(owner('bob')).toHaveAttribute('aria-pressed', 'false');
	await expect(assetRows).toHaveCount(0);
	await owner('bob').click();
	await alice.locator('.difficulty-row', { hasText: "bob's holding" }).click();

	const prepare = alice.getByRole('button', { name: 'Prepare Spread Rumors' });
	// Open and blank: nothing to write yet, so nothing stops her.
	await expect(alice.getByRole('textbox', { name: 'Rumor', exact: true })).toHaveValue('');
	await expect(prepare).toBeEnabled();
	// The watcher's mirror is fed by a draft sent shortly after a change: wait for it to show.
	await expect(carol.locator('.difficulty-row', { hasText: "bob's holding" })).toHaveAttribute('aria-pressed', 'true', {
		timeout: 10_000,
	});
	if (shots) {
		await alice.screenshot({ path: `${shots}/rumor-prep-open-blank-alice.png`, fullPage: true });
		await carol.screenshot({ path: `${shots}/rumor-prep-open-blank-carol.png`, fullPage: true });
	}

	// Secret: the words are required, so the button waits for them (and for a holder).
	await alice.getByText('Keep it secret for now').click();
	await expect(prepare).toBeDisabled();
	await alice.getByRole('checkbox', { name: "alice's artifact" }).click();
	await expect(prepare).toBeDisabled();
	await alice.getByRole('textbox', { name: 'Rumor', exact: true }).fill('She waters her wine.');
	await expect(prepare).toBeEnabled();
	await alice.getByRole('textbox', { name: 'Rumor', exact: true }).fill('');
	await expect(prepare).toBeDisabled();
	if (shots) await alice.screenshot({ path: `${shots}/rumor-prep-secret-blank-alice.png`, fullPage: true });

	// Back to open, and prepare it blank.
	await alice.getByText('Keep it secret for now').click();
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
	expect(preparedRes.status(), `prepare-plan failed: ${await preparedRes.text()}`).toBe(201);
	const { plan } = (await preparedRes.json()) as { plan: { id: number; plan_type: string } };
	expect(plan.plan_type).toBe('spread_rumors');
	await expect(alice.getByText('Prepare Spread Rumors')).toHaveCount(0, { timeout: 10_000 });

	// Fast-forward to its resolution: the pre-roll opens with the rumor field empty.
	const adv = await g.ctx.alice.request.post('/api/dev/advance-row', { data: { plan_id: plan.id } });
	expect(adv.ok(), `advance-row failed: ${await adv.text()}`).toBeTruthy();
	await reloadTable(alice);
	await reloadTable(carol);
	const rumorField = alice.getByRole('textbox', { name: 'The rumor', exact: true });
	const how = alice.getByRole('textbox', { name: 'How you are spreading it', exact: true });
	const cast = alice.getByRole('button', { name: 'Post & open the roll' });
	await expect(rumorField).toHaveValue('');
	await expect(alice.getByText('Starts from your preparation note')).toHaveCount(0);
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
