import { test, expect, type Browser } from './fixtures';
import { cleanupGameAfterEach, tableTitle } from './helpers';
import { E2E } from './baseUrl';
import { closeContextsAfterEach } from './helpers/make_war';

// The Rankings sheet: a podium in the title bar that opens one sheet, the same
// for every seat. While a ranking update is ahead it has two chips, Now and
// After row N, and a warning under the After board only; from row 13 it is the
// Now board alone. The arrows on the After board come from plans that have been
// prepared, which the unit and integration suites cover (rankingsSheet.test.ts,
// rankings_projected_integration_test.go); a seeded table has none, so here the
// After board is the Now board with nothing moving.

const PHONE = { width: 375, height: 812 };
const TWO = { width: 800, height: 1000 };

const track = cleanupGameAfterEach();
closeContextsAfterEach();

async function openTable(
  browser: Browser,
  body: Record<string, unknown>,
  viewport = PHONE,
  as = 'alice',
) {
  const ctx = await browser.newContext({ baseURL: E2E, viewport });
  expect((await ctx.request.post(`/api/dev/login?username=${as}`)).ok()).toBeTruthy();
  const seed = await ctx.request.post('/api/dev/seed', { data: body });
  expect(seed.ok()).toBeTruthy();
  const { game_id: tableId } = await seed.json();
  track(tableId);
  const page = await ctx.newPage();
  await page.goto(`/table/${tableId}`);
  await expect(tableTitle(page)).toHaveText(/\S/);
  return { ctx, page };
}

test('row 3: the podium opens Now, After row 4 adds the warning under a board that does not move', async ({ browser }) => {
  const { ctx, page } = await openTable(browser, {
    phase: 'main_event', players: ['alice', 'bob', 'carol'], current_row: 3,
  });
  const podium = page.getByRole('button', { name: 'Rankings', exact: true });
  await expect(podium).toBeVisible();
  await podium.click();

  const sheet = page.getByRole('dialog');
  await expect(sheet.getByRole('heading', { name: 'Rankings' })).toBeVisible();
  const chips = sheet.getByRole('navigation', { name: 'Which board' }).getByRole('button');
  await expect(chips).toHaveText(['Now', 'After row 4']);
  await expect(sheet.getByRole('button', { name: 'Now' })).toHaveAttribute('aria-current', 'page');
  await expect(sheet.getByText('This can change if anyone prepares')).toBeHidden();

  const board = sheet.locator('.board-grid');
  // The sheet slides up; measure once it has stopped.
  await expect.poll(async () => {
    const a = (await board.boundingBox())!.y;
    await page.waitForTimeout(150);
    return a === (await board.boundingBox())!.y;
  }).toBe(true);
  const nowBox = (await board.boundingBox())!;
  await sheet.getByRole('button', { name: 'After row 4' }).click();
  await expect(sheet.getByText('This can change if anyone prepares another plan before row 5.')).toBeVisible();
  const afterBox = (await board.boundingBox())!;
  expect(afterBox.y, 'the board stays where it was when the chips flip').toBeCloseTo(nowBox.y, 0);
  expect(afterBox.height).toBeCloseTo(nowBox.height, 0);

  // Reopening starts on Now again.
  await page.keyboard.press('Escape');
  await podium.click();
  await expect(sheet.getByRole('button', { name: 'Now' })).toHaveAttribute('aria-current', 'page');
  await ctx.close();
});

test('row 13: the same podium, and Now alone with no chips', async ({ browser }) => {
  const { ctx, page } = await openTable(browser, {
    phase: 'main_event', players: ['alice', 'bob', 'carol'], current_row: 13,
  });
  await page.getByRole('button', { name: 'Rankings', exact: true }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByRole('heading', { name: 'Rankings' })).toBeVisible();
  await expect(sheet.locator('.board-grid')).toBeVisible();
  await expect(sheet.getByRole('navigation', { name: 'Which board' })).toHaveCount(0);
  await expect(sheet.getByText('This can change')).toHaveCount(0);
  await ctx.close();
});

test('the Shake-Up: Now alone', async ({ browser }) => {
  const { ctx, page } = await openTable(browser, {
    phase: 'shake_up', players: ['alice', 'bob', 'carol'], shake_up_tokens: 3, shake_up_step: 'spending',
  });
  await page.getByRole('button', { name: 'Rankings', exact: true }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.locator('.board-grid')).toBeVisible();
  await expect(sheet.getByRole('navigation', { name: 'Which board' })).toHaveCount(0);
  await ctx.close();
});

test('two columns: the sheet covers the left column and leaves the chat alone', async ({ browser }) => {
  const { ctx, page } = await openTable(browser, {
    phase: 'main_event', players: ['alice', 'bob', 'carol'], current_row: 3,
  }, TWO);
  await page.getByRole('button', { name: 'Rankings', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  const sheet = (await dialog.boundingBox())!;
  const chat = (await page.getByRole('complementary', { name: 'Chat' }).boundingBox())!;
  expect(sheet.x + sheet.width).toBeLessThanOrEqual(chat.x + 1);
  await ctx.close();
});

test('the title stays centred with the podium there', async ({ browser }) => {
  const { ctx, page } = await openTable(browser, {
    phase: 'main_event', players: ['alice', 'bob', 'carol'], current_row: 3,
  });
  const box = (await tableTitle(page).boundingBox())!;
  expect(box.x + box.width / 2).toBeCloseTo(PHONE.width / 2, 0);
  await ctx.close();
});
