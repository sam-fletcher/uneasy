import { test, expect, type Page } from './fixtures';
import { cleanupGameAfterEach } from './helpers';
import { playerContext, seedGame } from './helpers/endgame';

// Round 16: every player sees one screen in the Shake-Up. The player the game waits on has their own
// live screen; everyone else sees a grey, inert copy of the FIRST waiting player's, drawn as them
// (ShakeUpView's screenPlayerID). A copy must send nothing however it is poked, and a viewer's own
// out-of-turn reaction under it must still work. (Each step's markup is compared in
// phases/shakeUpCopy.test.ts; this is the browser half.)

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
 *  in a copy until round 16's grey reached it). */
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
  await expect(form.getByText('Pick one option. It costs one token.')).toBeVisible();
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

test('the reaction window: a copy for the spender, a viewer\'s own reaction under the copy, and nothing sent by a copy', async ({ browser }) => {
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
  // In the reactor's words, not the spender's own ("You have no tokens left" / a Commit button).
  await expect(copy).toContainText('Each token of yours you spend raises or lowers it by one');
  expect((await g.state()).open_spend.pending_reactor_ids).toHaveLength(2);

  // The screen's frame is part of the copy: the spender's "Token pools" is grey, the reactor's own gold.
  expect(await poolsColour(spender), 'a copy\'s "Token pools" is not gold').not.toBe(await poolsColour(g.pages[reactA]));

  // Every button in the copy says it is inert, Lower included (it carries an aria-disabled of its own,
  // which copyGuard would otherwise leave as "false").
  await expect(copy.locator('button[aria-label^="Lower"]')).toHaveAttribute('aria-disabled', 'true');

  // The spender pokes the copy's reaction buttons: nothing is adjusted, nothing is sent after the announce.
  const sentBefore = g.writes[spenderName].length;
  for (const name of ['Raise', 'Lower', 'Let it stand']) await copy.getByRole('button', { name }).click({ force: true });
  expect((await g.state()).open_spend.adjustments, 'a copy raises nothing').toHaveLength(0);
  expect((await g.state()).open_spend.passes, 'a copy lets nothing stand').toHaveLength(0);
  expect(g.writes[spenderName].length, 'a copy sends nothing').toBe(sentBefore);
  await expect(spender.locator('[data-watching="off"]'), 'the spender has no reaction of their own to make').toHaveCount(0);

  // reactA lets it stand. The game still waits on reactB, so reactA now sees a copy of reactB's screen, and,
  // under it, their own reaction, which the server still accepts.
  await g.pages[reactA].getByRole('button', { name: 'Let it stand' }).click();
  const a = g.pages[reactA];
  await expect(a.locator('[data-watching="true"] .spend-panel')).toBeVisible();
  const own = a.locator('[data-watching="off"]');
  await expect(own.getByRole('heading', { name: 'Your move' })).toBeVisible();
  await expect(own.getByRole('button', { name: 'You let it stand' })).toBeDisabled();

  // reactA pokes the COPY of reactB's screen: nothing is sent. The copy's own buttons are reactB's.
  const writesA = g.writes[reactA].length;
  await a.locator('[data-watching="true"]').getByRole('button', { name: 'Raise' }).click({ force: true });
  expect(g.writes[reactA].length, 'the copy sends nothing').toBe(writesA);
  expect((await g.state()).open_spend.adjustments).toHaveLength(0);

  // …but their own reaction is live: raising the cost from under the copy adjusts it, as reactA.
  await own.getByRole('button', { name: 'Raise' }).click();
  await expect.poll(async () => (await g.state()).open_spend.adjustments.length).toBe(1);
  const adj = (await g.state()).open_spend.adjustments[0];
  expect(g.nameOf(adj.player_id), 'the reaction is the viewer\'s own').toBe(reactA);
  await g.close();
});

test('once the gate closes the cost is fixed: a watcher with tokens gets a plain copy, and a late adjust is refused', async ({ browser }) => {
  const g = await open(browser, 'spending', 3);
  const spenderName = g.nameOf(g.st.current_actor);
  const [reactA, reactB] = Object.keys(g.pages).filter((n) => n !== spenderName);
  const spender = g.pages[spenderName];
  await spender.getByRole('button', { name: /^Bump up a rank/ }).click();
  await spender.getByRole('button', { name: /^Announce/ }).click();
  await g.pages[reactA].getByRole('button', { name: 'Raise' }).click();
  await g.pages[reactA].getByRole('button', { name: 'Let it stand' }).click();
  await g.pages[reactB].getByRole('button', { name: 'Let it stand' }).click();

  // The gate is closed: the spender chooses, and both reactors (who still hold tokens) watch a copy of it.
  await expect(spender.getByRole('button', { name: 'Pay 1 more token' })).toBeVisible();
  for (const n of [reactA, reactB]) {
    const page = g.pages[n];
    await expect(page.locator('[data-watching="true"]').getByRole('button', { name: 'Pay 1 more token' })).toBeVisible();
    await expect(page.locator('[data-watching="off"]'), 'no move of their own once the cost is fixed').toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Raise' })).toHaveCount(0);
  }
  // The server agrees (owner, 2026-12-03): a late adjust or pass is a 409 and changes nothing.
  const spendID = (await g.state()).open_spend.spend.id;
  const late = await g.ctxs[reactB].request.post(`/api/tables/${g.id}/shake-up/adjust`, { data: { spend_id: spendID, adjustment: 1 } });
  expect(late.status()).toBe(409);
  const latePass = await g.ctxs[reactB].request.post(`/api/tables/${g.id}/shake-up/pass`, { data: { spend_id: spendID } });
  expect(latePass.status()).toBe(409);
  expect((await g.state()).open_spend.adjustments).toHaveLength(1);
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
