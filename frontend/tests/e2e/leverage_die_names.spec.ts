import { test, expect, type BrowserContext } from './fixtures';
import { cleanupGameAfterEach } from './helpers';
import * as sa from './helpers/seek_answers';

// The die toggle on each of your assets in a dice roll (AssetCardSelectable's .lev-tap, a chip) is a
// button of its own beside the card's header button, never inside it, and is named by its asset: a
// screen reader hears "Leverage alice's holding for +1 die", not the same words for every card. The
// tap and the keys work it once per press, the rest of the row still opens the card, and a locked
// toggle (committed on this roll) can't be tapped or reached with Tab.
//
// Seek Answers is only the vehicle: a roll everyone is in, with alice as the roller holding four assets.

const track = cleanupGameAfterEach();
const opened: BrowserContext[] = [];
test.afterEach(async () => {
	for (const c of opened.splice(0)) await c.close().catch(() => {});
});

test("a die toggle is named by its asset and sits beside its card's header: a tap or a key works it once, and the row still opens the card", async ({
	browser,
}) => {
	const t = await sa.setUp(browser, track, opened, [0, 1, 2]);
	await sa.openTables(t);
	const roll = await sa.castFromUI(t, 'I have learned the holdfast sits on an old smugglers road.');
	expect((await t.alice.ctx.request.post(`/api/rolls/${roll.id}/skip-vote`)).ok()).toBeTruthy();

	const { alice } = t;
	const page = alice.page;
	const region = page.getByRole('region', { name: 'Dice roll' });
	const toggle = (name: string) => region.getByRole('button', { name: `Leverage ${name} for +1 die` });
	const header = (name: string) =>
		region
			.locator('.card')
			.filter({ has: page.getByRole('button', { name: `Leverage ${name} for +1 die` }) })
			.locator('button.header');

	// ── open: named by its asset, and not inside the card's header button ───────────────────────
	const holding = "alice's holding";
	const t1 = toggle(holding);
	await expect(t1).toBeVisible();
	await expect(t1).toHaveAttribute('aria-pressed', 'false');
	const h = header(holding);
	await expect(h).toHaveAttribute('aria-expanded', 'false');
	await expect(h.getByRole('button', { name: /for \+1 die/ })).toHaveCount(0);

	// ── a tap picks it and opens nothing ───────────────────────────────────────────────────────
	await t1.click();
	await expect(t1).toHaveAttribute('aria-pressed', 'true');
	await expect(h).toHaveAttribute('aria-expanded', 'false');

	// ── Space and Enter each toggle it once: a second toggle per press would land back where it was
	await t1.focus();
	await page.keyboard.press('Space');
	await expect(t1).toHaveAttribute('aria-pressed', 'false');
	await page.keyboard.press('Enter');
	await expect(t1).toHaveAttribute('aria-pressed', 'true');

	// ── the rest of the row opens the card and leaves the pick alone; Tab goes header, then toggle
	await h.getByText(holding, { exact: true }).click();
	await expect(h).toHaveAttribute('aria-expanded', 'true');
	await expect(t1).toHaveAttribute('aria-pressed', 'true');
	await h.focus();
	await page.keyboard.press('Tab');
	await expect(t1).toBeFocused();

	// ── locked: committed on this roll, it can't be tapped or reached with Tab ─────────────────
	const artifact = "alice's artifact";
	const asset = (await sa.listAssets(alice.ctx.request, t.gameID)).find((a) => a.name === artifact)!;
	const commit = await alice.ctx.request.post(`/api/rolls/${roll.id}/leverage`, { data: { asset_id: asset.id } });
	expect(commit.ok(), await commit.text()).toBeTruthy();
	const locked = toggle(artifact);
	await expect(locked).toHaveAttribute('aria-disabled', 'true');
	await expect(locked).toHaveAttribute('aria-pressed', 'true');
	await expect(locked).toHaveAttribute('tabindex', '-1');
	// Playwright won't click a control that is aria-disabled, so force the tap: it must do nothing.
	await locked.click({ force: true });
	await expect(locked).toHaveAttribute('aria-pressed', 'true');
	await header(artifact).focus();
	await page.keyboard.press('Tab');
	await expect(locked).not.toBeFocused();
});
