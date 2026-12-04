import { test, expect, type Page } from './fixtures';
import { cleanupGameAfterEach } from './helpers';
import { playerContext, seedGame } from './helpers/endgame';

// Round 16: every player sees one screen in the Shake-Up. The player the game waits on has their own
// live screen; everyone else sees a grey, inert copy of the FIRST waiting player's, drawn as them
// (ShakeUpView's screenPlayerID). A copy must send nothing however it is poked. Round 21 (sealed
// rounds): a reactor who has picked keeps THEIR OWN screen (green "Ready", −/+ shut) and never gets a
// copy of the next one; a copy never draws another player's open pick. (Each step's markup is compared
// in phases/shakeUpCopy.test.ts; this is the browser half.)

const track = cleanupGameAfterEach();

/** Every write this tab sends to the server: the Shake-Up has no draft to relay, so a copy sends none.
 *  (The tab's presence heartbeat, POST .../activity, is the page's own and is left out.) */
function recordWrites(page: Page): string[] {
  const sent: string[] = [];
  page.on('request', (r) => {
    if (r.method() !== 'GET' && r.url().includes('/api/') && !r.url().endsWith('/activity')) sent.push(`${r.method()} ${new URL(r.url()).pathname}`);
  });
  return sent;
}

/** The "Token pools" heading's colour: deep gold on a live screen, and the copy's grey on a watcher's.
 *  It sits in the screen's frame, outside the open step, so it needs a switch of its own (it was gold
 *  in a copy until round 16's grey reached it). It is drawn only while no spend is open. */
const poolsColour = (page: Page) =>
  page.locator('.tokens-panel .sub-heading').evaluate((el) => getComputedStyle(el).color);

async function open(browser: import('@playwright/test').Browser, step: 'spending' | 'rolling', tokens: number) {
  const seeded = await seedGame({ phase: 'shake_up', players: ['alice', 'bob', 'carol'], shake_up_tokens: tokens, shake_up_step: step });
  track(seeded.game_id);
  const ctxs = Object.fromEntries(
    await Promise.all(['alice', 'bob', 'carol'].map(async (n) => [n, await playerContext(browser, n)] as const)),
  );
  const st = await (await ctxs.alice.request.get(`/api/tables/${seeded.game_id}/shake-up`)).json();
  const nameOf = (id: number) => seeded.players.find((p) => p.id === id)!.display_name;
  const pages: Record<string, Page> = {};
  const writes: Record<string, string[]> = {};
  for (const n of Object.keys(ctxs)) {
    pages[n] = await ctxs[n].newPage();
    writes[n] = recordWrites(pages[n]);
    await pages[n].goto(`/table/${seeded.game_id}`);
  }
  const state = async () => (await ctxs.alice.request.get(`/api/tables/${seeded.game_id}/shake-up`)).json();
  return {
    id: seeded.game_id, st, nameOf, pages, writes, state, ctxs,
    close: () => Promise.all(Object.values(ctxs).map((c) => c.close())),
  };
}

test('a watcher\'s copy of the announce step is the spender\'s form and announces nothing', async ({ browser }) => {
  const g = await open(browser, 'spending', 2);
  const spender = g.nameOf(g.st.current_actor);
  const watchers = Object.keys(g.pages).filter((n) => n !== spender);
  const watcher = g.pages[watchers[0]];

  const copy = watcher.locator('[data-watching="true"]');
  const form = copy.locator('.announce-form');
  await expect(form.getByText('Pick one option. It costs one token.')).toHaveCount(0); // the deleted line (2026-12-03)
  await expect(form.getByRole('group', { name: 'Option to spend a token on' })).toBeVisible();
  await expect(g.pages[spender].locator('[data-watching="true"]')).toHaveCount(0); // the spender's own is live

  // Poke every control in the copy, with force: nothing is picked, nothing is sent.
  for (const chip of await form.getByRole('button').all()) await chip.click({ force: true });
  await expect(form.locator('[aria-pressed="true"]')).toHaveCount(0);
  await form.getByRole('button', { name: /^Announce/ }).click({ force: true });
  expect((await g.state()).open_spend, 'a watcher announces nothing').toBeUndefined();
  expect(g.writes[watchers[0]], 'a watcher sends nothing').toEqual([]);

  // The spender's own tab does write (so the empty list above means something).
  await g.pages[spender].getByRole('button', { name: /^Bump up a rank/ }).click();
  await g.pages[spender].getByRole('button', { name: /^Announce/ }).click();
  await expect.poll(async () => (await g.state()).open_spend?.spend.player_id).toBe(g.st.current_actor);
  expect(g.writes[spender].length).toBeGreaterThan(0);
  await g.close();
});

test('the reaction window: a copy for the spender, a picked reactor keeps their own screen, and nothing sent by a copy', async ({ browser }) => {
  const g = await open(browser, 'spending', 2);
  const spenderName = g.nameOf(g.st.current_actor);
  const [reactA, reactB] = Object.keys(g.pages).filter((n) => n !== spenderName);
  const spender = g.pages[spenderName];
  await spender.getByRole('button', { name: /^Bump up a rank/ }).click();
  await spender.getByRole('button', { name: /^Announce/ }).click();

  // Both reactors are owed, each on their own live screen; the spender sees a copy of the first one's.
  await expect(g.pages[reactA].locator('.spend-panel')).toBeVisible();
  await expect(g.pages[reactB].locator('.spend-panel')).toBeVisible();
  await expect(g.pages[reactA].locator('[data-watching="true"]')).toHaveCount(0);
  const copy = spender.locator('[data-watching="true"] .spend-panel');
  await expect(copy).toBeVisible();
  // In the reactor's words and drawn as the reactor: their controls, not the spender's own screen.
  await expect(copy.getByRole('button', { name: 'Let it stand' })).toBeVisible();
  await expect(copy.locator('.react-controls')).toBeVisible();
  expect((await g.state()).open_spend.pending_reactor_ids).toHaveLength(2);

  // Every control in the copy says it is inert (−/+ carry an aria-disabled of their own, which copyGuard
  // would otherwise leave as "false").
  await expect(copy.getByRole('button', { name: 'Increase the move by 1' })).toHaveAttribute('aria-disabled', 'true');
  await expect(copy.getByRole('button', { name: 'Decrease the move by 1' })).toHaveAttribute('aria-disabled', 'true');

  // The spender pokes the copy's buttons: nothing is picked, nothing is sent after the announce.
  const sentBefore = g.writes[spenderName].length;
  for (const name of ['Increase the move by 1', 'Decrease the move by 1', /^Let it stand|^Raise|^Counteract/]) {
    await copy.getByRole('button', { name }).first().click({ force: true });
  }
  expect((await g.state()).open_spend.pending_reactor_ids, 'a copy picks nothing').toHaveLength(2);
  expect(g.writes[spenderName].length, 'a copy sends nothing').toBe(sentBefore);

  // reactA picks. The game still waits on reactB, but reactA KEEPS THEIR OWN screen (R21-155): the green
  // "Ready ✓ (tap to undo)", −/+ shut, not a grey copy of reactB's.
  const a = g.pages[reactA];
  await a.getByRole('button', { name: 'Let it stand' }).click();
  await expect(a.getByRole('button', { name: 'Ready ✓ (tap to undo)' })).toBeVisible();
  await expect(a.locator('.shake-up [data-watching="true"]')).toHaveCount(0); // the table's heading is a watcher's, outside the screen
  await expect(a.getByRole('button', { name: 'Increase the move by 1' })).toBeDisabled();
  // The spender's copy moves on to reactB's screen: reactA's pick is on none of it.
  await expect(spender.locator('[data-watching="true"] .react-controls')).toBeVisible();
  await expect(spender.getByText('Ready ✓')).toHaveCount(0);
  await expect(spender.getByText('You picked')).toHaveCount(0);
  const sp0 = (await (await g.ctxs[spenderName].request.get(`/api/tables/${g.id}/shake-up`)).json()).open_spend;
  expect(sp0.my_pick, 'the spender holds no pick').toBeNull();
  expect(JSON.stringify(sp0.rounds ?? []), 'no revealed round yet').toBe('[]');
  expect(sp0.picked_ids).toHaveLength(1);

  // reactB watches nothing of reactA's pick either: their own screen is live and shows no "Ready".
  await expect(g.pages[reactB].getByText('Ready ✓')).toHaveCount(0);
  await expect(g.pages[reactB].locator('.shake-up [data-watching="true"]')).toHaveCount(0);

  // reactA's tab pokes nothing it shouldn't: the green button is its own, and undoing is a real write.
  const writesA = g.writes[reactA].length;
  await a.getByRole('button', { name: 'Ready ✓ (tap to undo)' }).click();
  await expect(a.getByRole('button', { name: 'Let it stand' })).toBeVisible();
  expect(g.writes[reactA].length, 'undo is one write').toBe(writesA + 1);
  expect((await g.state()).open_spend.picked_ids).toHaveLength(0);
  await g.close();
});

test('once the window closes the cost is fixed: a watcher with tokens gets a plain copy of the pay screen, and a late pick is refused', async ({ browser }) => {
  const g = await open(browser, 'spending', 3);
  const spenderName = g.nameOf(g.st.current_actor);
  const [reactA, reactB] = Object.keys(g.pages).filter((n) => n !== spenderName);
  const spender = g.pages[spenderName];
  await spender.getByRole('button', { name: /^Bump up a rank/ }).click();
  await spender.getByRole('button', { name: /^Announce/ }).click();
  const a = g.pages[reactA];
  await a.getByRole('button', { name: 'Increase the move by 1' }).click();
  await a.getByRole('button', { name: 'Raise by 1' }).click();
  await g.pages[reactB].getByRole('button', { name: 'Let it stand' }).click();
  // Round 1 raised the cost and spent only one side's tokens, so no second round opens: the window closes.

  // The spender chooses, and both reactors (who still hold tokens) watch a copy of it.
  await expect(spender.getByRole('button', { name: 'Pay 1 more' })).toBeVisible();
  for (const n of [reactA, reactB]) {
    const page = g.pages[n];
    await expect(page.locator('[data-watching="true"]').getByRole('button', { name: 'Pay 1 more' })).toBeVisible();
    await expect(page.locator('.react-controls'), 'no move of their own once the cost is fixed').toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Increase the move by 1' })).toHaveCount(0);
  }
  // The copy is inert: poking it sends nothing.
  const writesB = g.writes[reactB].length;
  await g.pages[reactB].locator('[data-watching="true"]').getByRole('button', { name: 'Pay 1 more' }).click({ force: true });
  expect(g.writes[reactB].length, 'the pay copy sends nothing').toBe(writesB);
  expect((await g.state()).open_spend.spend.id).toBeGreaterThan(0);

  // The server agrees: a late pick or withdraw is a 409 and changes nothing; the removed adjust/pass
  // routes (round 21) are gone for a tab still on old code.
  const sp = (await g.state()).open_spend;
  const late = await g.ctxs[reactB].request.post(`/api/tables/${g.id}/shake-up/pick`, { data: { spend_id: sp.spend.id, round: sp.round, move: 1 } });
  expect(late.status()).toBe(409);
  const lateWithdraw = await g.ctxs[reactB].request.post(`/api/tables/${g.id}/shake-up/withdraw`, { data: { spend_id: sp.spend.id, round: sp.round } });
  expect(lateWithdraw.status()).toBe(409);
  const oldRoute = await g.ctxs[reactB].request.post(`/api/tables/${g.id}/shake-up/adjust`, { data: { spend_id: sp.spend.id, adjustment: 1 } });
  expect(oldRoute.status(), 'a tab on old code gets a 404 and needs a reload').toBe(404);
  expect((await g.state()).open_spend.extra).toBe(sp.extra);
  await g.close();
});

test('the roll for tokens: a watcher sees the roller\'s leverage screen and rolls nothing', async ({ browser }) => {
  const g = await open(browser, 'rolling', 0);
  const roller = g.nameOf(g.st.current_roller_id);
  const watchers = Object.keys(g.pages).filter((n) => n !== roller);
  const watcher = g.pages[watchers[0]];

  const copy = watcher.locator('[data-watching="true"]');
  await expect(copy.getByRole('button', { name: /^Roll the dice|^Commit \d+ and roll/ })).toBeVisible();
  await expect(watcher.getByText('is rolling for')).toHaveCount(0);
  await expect(g.pages[roller].locator('[data-watching="true"]')).toHaveCount(0);

  // Every word of the copy is grey, the section labels too: they take the gold text token, so the copy's
  // switch re-points them. The roller's own are gold.
  const colourOf = (page: Page, root: string) =>
    page.locator(`${root} .section-label`).first().evaluate((el) => getComputedStyle(el).color);
  expect(await colourOf(watcher, '[data-watching="true"]'), 'a copy\'s labels are not gold').not.toBe(await colourOf(g.pages[roller], 'body'));

  expect(await poolsColour(watcher), 'a copy\'s "Token pools" is the copy\'s grey').toBe(await colourOf(watcher, '[data-watching="true"]'));
  expect(await poolsColour(watcher), 'the roller\'s own "Token pools" is gold').not.toBe(await poolsColour(g.pages[roller]));

  await copy.getByRole('button', { name: /^Roll the dice/ }).click({ force: true });
  expect(g.writes[watchers[0]], 'a watcher rolls nothing').toEqual([]);
  expect((await g.state()).current_roller_id, 'the roll is still the roller\'s').toBe(g.st.current_roller_id);
  await g.close();
});
