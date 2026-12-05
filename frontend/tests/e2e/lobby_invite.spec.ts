import { test, expect } from './fixtures';
import { cleanupGameAfterEach, expectHeading, tableTitle } from './helpers';
import { paint, playerContext } from './helpers/endgame';

// The lobby, at phone width, for the host and a guest.
//
// player_join and start_prologue cover who is seated and who may start. This
// covers what's on the screen: the verdict is one sentence under the table
// page's heading rather than a framed card, and inviting is a button by it,
// filled while it's the host's next move (owner, 2026-12-04). It shares the
// table's join link: copied on a laptop, the share sheet on a phone. The code
// stays as a line for reading aloud, and both go when the table is full.

const track = cleanupGameAfterEach();

test('the lobby: a verdict with no frame, and an Invite button that is filled until someone joins', async ({ browser }) => {
  const clipboard = { permissions: ['clipboard-read', 'clipboard-write'] as string[] };
  const aliceCtx = await playerContext(browser, 'alice', clipboard);
  const { game } = await (await aliceCtx.request.post('/api/tables')).json();
  track(game.id);
  const link = new RegExp(`/join/${game.join_code}$`);

  const alice = await aliceCtx.newPage();
  await alice.goto(`/table/${game.id}`);
  await expect(tableTitle(alice)).toHaveText('Lobby');

  // Alone, the host can only invite: Invite is the filled button, first, and
  // Start waits greyed beside it with the sentence saying why.
  await expectHeading(alice, 'Waiting on 1 more player. Gather the table');
  await expect(alice.getByText('You can start the Prologue once at least one more player has joined.')).toBeVisible();
  const invite = alice.getByRole('button', { name: 'Invite friends' });
  await expect(invite).toHaveClass(/\bprimary\b/);
  await expect(alice.getByRole('button', { name: 'Start Prologue' })).toBeDisabled();
  await expect(alice.getByText(`Or tell them the code ${game.join_code}.`)).toBeVisible();
  expect((await invite.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  // The roster is the people seated, and nothing else.
  await expect(alice.locator('.table-roster li')).toHaveCount(1);

  // On a laptop (a fine pointer) it copies the bare link, with no sentence, and says so.
  await invite.click();
  await expect(alice.getByText('Link copied.')).toBeVisible();
  expect(await alice.evaluate(() => navigator.clipboard.readText())).toMatch(new RegExp(`^https?://[^ ]+/join/${game.join_code}$`));

  // Bob joins: Start becomes the filled button and Invite steps down to the outline.
  const bobCtx = await playerContext(browser, 'bob', { hasTouch: true, isMobile: true });
  expect((await bobCtx.request.post('/api/tables/join', { data: { join_code: game.join_code } })).ok()).toBeTruthy();
  await expectHeading(alice, 'Your move. Start the Prologue');
  await expect(alice.getByRole('button', { name: 'Start Prologue' })).toBeEnabled();
  await expect(invite).toHaveClass(/\bsecondary\b/);
  await expect(alice.locator('.lobby .action-btn.primary')).toHaveCount(1);
  const verdict = await paint(alice.locator('.verdict'));
  expect(verdict.borderWidth, 'the verdict is not a card').toBe('0px');
  expect(verdict.background).toBe('rgba(0, 0, 0, 0)');

  // The guest: the same sentence-and-buttons shape, with only the outlined Invite.
  // Bob is on a phone, so Invite opens the share sheet (stubbed here, since a
  // headless browser has none) with the link alone.
  const bob = await bobCtx.newPage();
  await bob.addInitScript(() => {
    (window as unknown as { shared: ShareData[] }).shared = [];
    navigator.share = async (data?: ShareData) => {
      (window as unknown as { shared: ShareData[] }).shared.push(data ?? {});
    };
  });
  await bob.goto(`/table/${game.id}`);
  await expectHeading(bob, 'Waiting on alice. Start the Prologue');
  await expect(bob.getByText('No one can join once it starts, so chase up anyone missing.')).toBeVisible();
  await expect(bob.locator('.lobby .action-btn.primary')).toHaveCount(0);
  await bob.getByRole('button', { name: 'Invite friends' }).click();
  const shared = await bob.evaluate(() => (window as unknown as { shared: ShareData[] }).shared);
  expect(shared).toHaveLength(1);
  expect(shared[0].url).toMatch(link);
  expect(shared[0].text, 'no sentence: the preview card makes the pitch').toBeUndefined();
  await expect(bob.getByText('Link copied.')).toHaveCount(0);

  // A full table offers no invite and no code, on either screen.
  for (const name of ['carol', 'dave', 'erin']) {
    const ctx = await playerContext(browser, name);
    expect((await ctx.request.post('/api/tables/join', { data: { join_code: game.join_code } })).ok()).toBeTruthy();
    await ctx.close();
  }
  await expect(alice.getByText('5 seated · table full')).toBeVisible();
  for (const page of [alice, bob]) {
    await expect(page.getByRole('button', { name: 'Invite friends' })).toHaveCount(0);
    await expect(page.getByText(game.join_code)).toHaveCount(0);
  }

  await Promise.all([aliceCtx.close(), bobCtx.close()]);
});
