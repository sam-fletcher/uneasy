import { test, expect, type Page } from './fixtures';
import { cleanupGameAfterEach, expectHeading, stepHeading, tableTitle } from './helpers';
import { paint, playShakeUpToEnd, playerContext, resolveToken, seedGame } from './helpers/endgame';

// The Shake-Up and the end of the game, read at phone width.
//
// The first spec loads the board the seed gives at row 14, which is the board a
// real table gets: the rolling step with the first roll open. It loads it as each
// of the three seats and checks the table's error boundary shows no fallback.
//
// The next two specs play one spend through the real screens, as the three
// players would: announce, react, pay or abandon. They check the behaviour (the
// reaction gate, the cost floor, pay-or-abandon) and, with it, what the
// redesign ruled for the screen: an option is a chip and the pick is the bright
// gold border with no fill, a raised cost is a notice (a mark and coloured
// words) and not a tinted strip, the reaction buttons are plain buttons with no
// main one, and nothing is framed. The last plays a whole Shake-Up out to reach
// the ended screen, which the seed endpoint has no way to produce.

const track = cleanupGameAfterEach();

// What the table's error boundary shows in place of a phase view that threw.
const ERROR_FALLBACK = 'Something went wrong displaying this part of the table.';

test('the seeded Shake-Up board loads for every seat, with no error fallback', async ({ browser }) => {
  // Default seed: the rolling step, zero tokens, first roll open.
  const seeded = await seedGame({
    phase: 'shake_up',
    players: ['alice', 'bob', 'carol'],
  });
  track(seeded.game_id);
  const ctxs = Object.fromEntries(
    await Promise.all(
      ['alice', 'bob', 'carol'].map(async (n) => [n, await playerContext(browser, n)] as const),
    ),
  );
  // The first roller is whoever the server says rolls first (reverse rank).
  const st = await (await ctxs.alice.request.get(`/api/tables/${seeded.game_id}/shake-up`)).json();
  const rollerName = seeded.players.find((p) => p.id === st.current_roller_id)!.display_name;
  // The roller's own button reads "(you)" after the name.
  const rollerOnTheClock = new RegExp(`View ${rollerName}'s retinue( \\(you\\))? — (your|their) move`);
  for (const name of Object.keys(ctxs)) {
    const page = await ctxs[name].newPage();
    await page.goto(`/table/${seeded.game_id}`);
    await expect(tableTitle(page), `${name} sees the Shake-Up`).toContainText('Shake-Up');
    // The Players bar names the roller only once the view has fetched the
    // Shake-Up state, so that is the sign the board has drawn. If the view threw
    // instead, the fallback shows, and the wait ends on it so the assertion below
    // reports it.
    await expect(
      page.getByText(ERROR_FALLBACK).or(page.getByRole('button', { name: rollerOnTheClock })),
      `${name}'s board draws`,
    ).toBeVisible();
    await expect(page.getByText(ERROR_FALLBACK), `${name} sees no error fallback`).toHaveCount(0);
  }
  await Promise.all(Object.values(ctxs).map((c) => c.close()));
});

async function openShakeUp(browser: import('@playwright/test').Browser, tokens: number) {
  const seeded = await seedGame({
    phase: 'shake_up',
    players: ['alice', 'bob', 'carol'],
    shake_up_tokens: tokens,
    shake_up_step: 'spending',
  });
  track(seeded.game_id);
  const ctxs = Object.fromEntries(
    await Promise.all(
      ['alice', 'bob', 'carol'].map(async (n) => [n, await playerContext(browser, n)] as const),
    ),
  );
  // Whoever the server says announces first (reverse rank), and the other two react.
  const st = await (await ctxs.alice.request.get(`/api/tables/${seeded.game_id}/shake-up`)).json();
  const spenderName = seeded.players.find((p) => p.id === st.current_actor)!.display_name;
  const reactorNames = seeded.players.map((p) => p.display_name).filter((n) => n !== spenderName);
  const pages: Record<string, Page> = {};
  for (const n of Object.keys(ctxs)) {
    pages[n] = await ctxs[n].newPage();
    await pages[n].goto(`/table/${seeded.game_id}`);
  }
  const close = () => Promise.all(Object.values(ctxs).map((c) => c.close()));
  return { id: seeded.game_id, pages, spenderName, reactorNames, close };
}

test('a spend: announce, react, and pay the raised cost', async ({ browser }) => {
  const g = await openShakeUp(browser, 2);
  const spender = g.pages[g.spenderName];
  const [reactA, reactB] = g.reactorNames.map((n) => g.pages[n]);

  await expect(tableTitle(spender)).toContainText('Shake-Up');
  await expectHeading(spender, 'Your move. Spend a token');
  // A reactor sees the spender's own screen, grey (round 16: one screen for everyone): the same
  // form, in the spender's words, with its options and its Announce button greyed out and inert.
  const copyOfAnnounce = reactA.locator('[data-watching="true"] .announce-form');
  await expect(copyOfAnnounce.getByText('Pick one option. It costs one token.')).toBeVisible();
  await expect(copyOfAnnounce.getByRole('button', { name: /^Take a peer asset/ })).toHaveAttribute('aria-disabled', 'true');
  await expect(copyOfAnnounce.getByRole('button', { name: /^Announce/ })).toBeDisabled();
  // What a reaction costs is said above the choice, and each token moves the cost by one (not a cap of one).
  await expect(spender.getByText(
    'Pick one option. It costs one token. Others may spend tokens of their own before you commit, each raising or lowering the cost by one.',
  )).toBeVisible();
  await expect(spender.getByRole('group', { name: 'Option to spend a token on' })).toBeVisible();
  // One heading and the decision's order: the track, both explainers (shut), the pools, then the choice.
  await expect(spender.locator('.shake-up h2, .shake-up h3.step')).toHaveCount(0);
  await expect(spender.getByRole('button', { name: 'About the Shake-Up' })).toHaveAttribute('aria-expanded', 'false');
  await expect(spender.getByRole('button', { name: 'What can happen?' })).toHaveAttribute('aria-expanded', 'false');

  // The options are chips. Picking one gives it the bright gold border and its
  // words, in the same fill as the chips beside it: a pick is never a fill.
  const you = await resolveToken(spender, '--color-you');
  const take = spender.getByRole('button', { name: 'Take a peer asset' });
  const bump = spender.getByRole('button', { name: /^Bump up a rank/ });
  await expect(take).toHaveAttribute('aria-pressed', 'false');
  await take.click();
  await expect(take).toHaveAttribute('aria-pressed', 'true');
  const picked = await paint(take);
  const other = await paint(bump);
  expect(picked.borderColor, 'the picked option wears bright gold').toBe(you);
  expect(other.borderColor, 'the others do not').not.toBe(you);
  expect(picked.background, 'the pick adds no fill').toBe(other.background);
  expect(parseFloat(picked.radius), 'a chip is fully rounded').toBeGreaterThan(20);
  expect((await take.boundingBox())!.height).toBeGreaterThanOrEqual(44);

  // Then the target, and the main button announces it.
  await spender.getByRole('checkbox').first().click();
  const announce = spender.getByRole('button', { name: /^Announce/ });
  await expect(announce).toBeEnabled();
  await announce.click();

  // Everyone sees the open spend, announced, with the cost so far.
  for (const page of [spender, reactA, reactB]) {
    await expect(page.locator('.spend-panel')).toBeVisible();
    await expect(page.locator('.spend-phrase')).toContainText('announced: Take a peer asset');
  }
  // The spender waits on the reactors, and the who-line says so once.
  await expect(stepHeading(spender)).toHaveText(/^Waiting on .*\. React to the spend$/);
  await expectHeading(reactA, /^Your move.*\. React to the spend$/);

  // The line above the buttons says what a reaction costs the reactor and what it does.
  await expect(reactA.locator('.spend-panel')).toContainText(
    'Each token of yours you spend raises or lowers it by one',
  );

  // The reactors get three plain buttons and no main one (each acts on the
  // spot, so none of them is "the" next step). The panel itself has no outline.
  await expect(reactA.getByRole('button', { name: 'Raise' })).toBeEnabled();
  await expect(reactA.getByRole('button', { name: 'Let it stand' })).toBeEnabled();
  await expect(reactA.locator('.spend-panel .action-btn.primary')).toHaveCount(0);
  const panel = await paint(reactA.locator('.spend-panel'));
  expect(panel.borderWidth, 'the step has no outline').toBe('0px');
  expect(panel.background).toBe('rgba(0, 0, 0, 0)');

  // The cost can't go below 1. The −1 button is greyed through aria-disabled
  // (never opacity), still presses, and says why in a notice.
  const lower = reactA.getByRole('button', { name: 'Lower' });
  await expect(lower).toHaveAttribute('aria-disabled', 'true');
  expect(await lower.evaluate((el) => getComputedStyle(el).opacity), 'greyed, not faded').toBe('1');
  await lower.click({ force: true });
  const floorNotice = reactA.locator('.notice', { hasText: "The cost can't go below 1 token." });
  await expect(floorNotice).toBeVisible();
  await expect(floorNotice).toHaveAttribute('data-tone', 'warning');

  // One reactor raises the cost. Raising clears every pass, so both have to
  // let it stand before the spender can go on.
  await reactA.getByRole('button', { name: 'Raise' }).click();
  await expect(spender.locator('.adjustment-history')).toContainText('raised the cost by 1');
  // The row keeps one height, with three equal buttons, before and after a reactor lets it stand
  // ("You let it stand" used to wrap and grow the row).
  // (After B lets it stand the game still waits on A, so B's screen is a copy of A's with B's own
  // reaction under it: the last row is B's own both before and after.)
  const reactRow = reactB.locator('.react-buttons').last();
  const heights = async () => reactRow.getByRole('button').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
  const before = await heights();
  expect(new Set(before).size, 'three buttons of one height').toBe(1);
  const rowBefore = (await reactRow.boundingBox())!.height;
  await reactB.getByRole('button', { name: 'Let it stand' }).click();
  await expect(reactB.getByRole('button', { name: 'You let it stand' })).toBeDisabled();
  expect((await reactRow.boundingBox())!.height, 'the row did not grow').toBe(rowBefore);
  expect(await heights(), 'the buttons are still equal').toEqual(before);
  await expect(stepHeading(spender)).toContainText('React to the spend');
  await reactA.getByRole('button', { name: 'Let it stand' }).click();

  // The raised cost is a notice (a mark and words in the warning colour), and
  // the spender chooses: pay the extra, or abandon.
  const raised = spender.locator('.notice', { hasText: 'The cost was raised to 2' });
  await expect(raised).toBeVisible();
  await expect(raised).toHaveAttribute('data-tone', 'warning');
  expect((await paint(raised)).background, 'a notice has no tint').toBe('rgba(0, 0, 0, 0)');
  const pay = spender.getByRole('button', { name: 'Pay 1 more token' });
  await expect(pay).toBeVisible();
  await expect(spender.getByRole('button', { name: 'Abandon' })).toBeVisible();
  // One main button in the step: Pay is it, Abandon is a plain one.
  await expect(spender.locator('.spend-panel .action-btn.primary')).toHaveCount(1);

  await pay.click();
  for (const page of [spender, reactA, reactB]) {
    await expect(page.locator('.spend-panel')).toHaveCount(0);
  }
  // The spender's pool reads 0 (the token pools say it; "Your tokens: N" is gone).
  await expect(spender.getByText('Your tokens:')).toHaveCount(0);
  await g.close();
});

test('a spend the spender cannot afford is abandoned, and says so', async ({ browser }) => {
  // One token each: announcing burns the spender's, so a raise by anyone cannot be paid.
  const g = await openShakeUp(browser, 1);
  const spender = g.pages[g.spenderName];
  const [reactA, reactB] = g.reactorNames.map((n) => g.pages[n]);

  // A bump option needs no target.
  await spender.getByRole('button', { name: /^Bump up a rank/ }).click();
  await spender.getByRole('button', { name: /^Announce/ }).click();
  await expect(reactA.locator('.spend-panel')).toBeVisible();

  await reactA.getByRole('button', { name: 'Raise' }).click();
  await reactB.getByRole('button', { name: 'Let it stand' }).click();

  // The loss is a notice in the danger colour, and Abandon is the only way on.
  const forced = spender.locator('.notice', { hasText: 'The spend must be abandoned' });
  await expect(forced).toBeVisible();
  await expect(forced).toHaveAttribute('data-tone', 'danger');
  await expect(spender.getByRole('button', { name: /^Pay/ })).toHaveCount(0);
  await spender.getByRole('button', { name: 'Abandon' }).click();
  await expect(spender.locator('.spend-panel')).toHaveCount(0);
  await g.close();
});

test('the ended screen is "Final standings": one heading, no who-line, and the recap with the final board', async ({ browser }) => {
  const seeded = await seedGame({
    phase: 'shake_up',
    players: ['alice', 'bob', 'carol'],
    shake_up_tokens: 0,
    shake_up_step: 'rolling',
  });
  track(seeded.game_id);
  const ctxs = Object.fromEntries(
    await Promise.all(
      ['alice', 'bob', 'carol'].map(async (n) => [n, await playerContext(browser, n)] as const),
    ),
  );
  // Mid-game the seeded retinues hold assets one tear from destruction, so the chips carry the
  // red at-risk badge. That is what makes the assertion after the end bite.
  const during = await ctxs.alice.newPage();
  await during.goto(`/table/${seeded.game_id}`);
  await expect(during.getByRole('navigation', { name: 'Players' }).locator('.corner-mark[data-tone="act"]')).not.toHaveCount(0);
  await during.close();

  await playShakeUpToEnd((n) => ctxs[n].request, seeded.game_id, seeded.players);

  const page = await ctxs.alice.newPage();
  await page.goto(`/table/${seeded.game_id}`);
  await expect(tableTitle(page)).toHaveText('Game over');

  // One heading, the table page's, with no who-line (nobody is owed anything), and
  // none of the view's own ("Game Over", "Final Rankings").
  await expect(stepHeading(page)).toHaveText('Final standings');
  await expect(page.locator('.step-heading .who-line')).toHaveCount(0);
  await expect(page.locator('.ended h2, .ended h3, .ended h4')).toHaveCount(0);
  await expect(page.getByText('The public record is sealed. Thank you for playing.')).toBeVisible();

  // The recap the Prologue's closing ends on: the board, a row per player (assets by
  // type, a › to the retinue), then Laws and Rumors. Nothing is sorted by total.
  const recap = page.getByRole('region', { name: 'How the table stands' });
  await expect(recap).toBeVisible();
  const rows = recap.locator('.recap-row');
  await expect(rows).toHaveCount(3);
  await expect(rows.first().locator('.tally-count')).toHaveCount(4);
  const names = (await rows.locator('.player-name-text').allTextContents()).map((t) => t.replace('You', 'alice'));
  expect(names, 'seat order, not sorted by total').toEqual(['alice', 'bob', 'carol']);
  await rows.nth(1).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');

  // Nothing can be broken once the game has ended, so no chip carries the at-risk badge.
  await expect(page.getByRole('navigation', { name: 'Players' }).locator('.corner-mark[data-tone="act"]')).toHaveCount(0);

  // Laws and Rumors open their tabs on the Public Record.
  await page.locator('.record-pair .record-row').nth(1).click();
  await expect(
    page.getByRole('navigation', { name: 'Public Record' }).getByRole('button', { name: /Rumors/ }),
  ).toHaveAttribute('aria-current', 'page');

  await Promise.all(Object.values(ctxs).map((c) => c.close()));
});
