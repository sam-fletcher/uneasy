import { test, expect, type Page } from './fixtures';
import { cleanupGameAfterEach, expectHeading, expectWaitingOn, visitTable } from './helpers';
import { holdReads } from './helpers/sockets';
import {
	actOK,
	closeContextsAfterEach,
	decreeState,
	forceAndSettle,
	pickCard,
	resolvingDecree,
	spareAsset,
} from './helpers/propose_decree';

// What this spec is about comes after a roll, so the roll's sheet is closed as it gets in the way.
test.use({ passRollSheets: true });

// What a decree's page does when the server says no, or fails. Either may be news the page missed, so it
// loads the table: the heading, the player row's marks and the form move on together. A refusal's line stays
// while the step it was about is in front, and goes when that step does; what the player typed or picked stays.

const track = cleanupGameAfterEach();
closeContextsAfterEach();

const PHONE = { width: 375, height: 812 };
const NOT_YET = 'it is not your turn to amend the law';

/** Makes a page miss every live message once `__deaf` is set, its socket still up: the page hears nothing, and
 *  nothing is logged. Set up before the page loads. */
const canDeafen = (page: Page) =>
	page.addInitScript(() => {
		window.WebSocket = new Proxy(window.WebSocket, {
			construct(target, args: [string | URL, (string | string[])?]) {
				const socket = new target(...args);
				// The first listener on the socket, so it runs before the app's own and can stop it.
				socket.addEventListener('message', (ev) => {
					if ((window as unknown as { __deaf?: boolean }).__deaf) ev.stopImmediatePropagation();
				});
				return socket;
			},
		});
	});

const deafen = (page: Page) => page.evaluate(() => ((window as unknown as { __deaf?: boolean }).__deaf = true));

/** A marred decree at carol's turn to amend (bob signs, so he amends after her), with her page open at it. */
async function carolAmending(browser: Parameters<typeof resolvingDecree>[0], opts: { deaf?: boolean } = {}) {
	const { g, planID } = await resolvingDecree(browser, { powerOrder: 'alice-last', viewport: PHONE });
	track(g.gameID);
	await actOK(g, 'alice', planID, 'start-debate', { text: 'No private armies within the capital.' });
	const { roll } = await actOK(g, 'bob', planID, 'call-roll');
	await forceAndSettle(g, planID, roll.id, 'mar');
	const carol = await g.ctx.carol.newPage();
	if (opts.deaf) await canDeafen(carol);
	await visitTable(carol, g.gameID);
	const words = carol.getByPlaceholder('The amended law…');
	const submit = carol.getByRole('button', { name: 'Submit amendment' });
	await expect(words).toBeEnabled();
	return { g, planID, carol, words, submit };
}

/**
 * The next POST to `route` is answered inside the page, without a request, as the server words a
 * refusal or a failure. Chrome then logs no failed load, which the fixtures would fail the test on.
 */
const answerNext = (page: Page, route: string, status: number, error: string) =>
	page.evaluate(
		([suffix, code, message]) => {
			const real = window.fetch.bind(window);
			window.fetch = async (input, init) => {
				const url = input instanceof Request ? input.url : String(input);
				if (init?.method !== 'POST' || !url.endsWith(suffix as string)) return real(input, init);
				window.fetch = real;
				return new Response(JSON.stringify({ error: message }), {
					status: code as number,
					headers: { 'content-type': 'application/json' },
				});
			};
		},
		[`/${route}`, status, error] as const,
	);

const TABLE_STATE = /\/api\/tables\/\d+\/state$/;
const isTableRead = (url: string) => TABLE_STATE.test(url);

test('a refusal loads the table: a page that missed the move goes to the step it is now at', async ({ browser }) => {
	const { g, planID, carol, words, submit } = await carolAmending(browser, { deaf: true });
	await words.fill('No private armies, anywhere.');
	// carol takes her turn on another device, and this page hears nothing of it.
	await deafen(carol);
	await actOK(g, 'carol', planID, 'skip-amend');
	await expect(submit).toBeEnabled();

	await answerNext(carol, 'amend-decree', 409, NOT_YET);
	await submit.click();

	// bob's turn now: the heading and the player row say so, her screen is a copy of his with its button greyed,
	// and the refusal's line went with the step it was about.
	await expectWaitingOn(carol, ['bob'], 'carol');
	await expectHeading(carol, 'Waiting on bob. Amend the law');
	await expect(submit).toBeDisabled();
	await expect(carol.getByText(NOT_YET)).toHaveCount(0);
});

test('a refusal or a failure keeps the line, the words, the focus and the place while the step is in front', async ({
	browser,
}) => {
	const { carol, words, submit } = await carolAmending(browser);
	const table = await holdReads(carol, TABLE_STATE);
	await words.fill('No private armies, anywhere.');

	for (const [status, error] of [
		[409, NOT_YET],
		[500, 'could not save amendment'],
	] as const) {
		await answerNext(carol, 'amend-decree', status, error);
		table.arm(true);
		await submit.click();
		await expect(carol.getByText(error)).toBeVisible();
		await expect.poll(() => table.held()).toBe(1);
		// The load is out: no second tap for this move. (A busy button reads "…", so it is found by its place.)
		await expect(carol.locator('.action-btn.primary:not(.send)')).toBeDisabled();
		await words.focus();
		const before = await words.boundingBox();

		table.arm(false);
		table.release();
		await expect(submit).toBeEnabled();
		await expect(carol.getByText(error)).toBeVisible();
		await expect(words).toHaveValue('No private armies, anywhere.');
		await expect(words).toBeFocused();
		expect(await words.boundingBox()).toEqual(before);
	}
});

test('a refusal’s line goes when the amender changes', async ({ browser }) => {
	const { g, planID, carol, submit, words } = await carolAmending(browser);
	await words.fill('No private armies, anywhere.');
	await answerNext(carol, 'amend-decree', 409, 'not just yet');
	await submit.click();
	await expect(carol.getByText('not just yet')).toBeVisible();

	// The turn is taken elsewhere, and this page hears of it: the line was about her turn.
	await actOK(g, 'carol', planID, 'skip-amend');
	await expect(submit).toBeDisabled();
	await expect(carol.getByText('not just yet')).toHaveCount(0);
});

/** A decree with its debate open, bob and carol each still to decide, and an asset picked on bob's page. */
async function bobPicking(browser: Parameters<typeof resolvingDecree>[0]) {
	const { g, planID } = await resolvingDecree(browser, { viewport: PHONE });
	track(g.gameID);
	await actOK(g, 'alice', planID, 'start-debate', { text: 'No private armies within the capital.' });
	const bob = await g.ctx.bob.newPage();
	await visitTable(bob, g.gameID);
	const spare = await spareAsset(g, 'bob');
	await pickCard(bob, spare.name);
	const join = bob.getByRole('button', { name: 'Join', exact: true });
	await expect(join).toBeEnabled();
	return { g, planID, bob, join };
}

test('a picked asset stays while the decision is still owed, through a refusal and another’s decision', async ({
	browser,
}) => {
	const { g, planID, bob, join } = await bobPicking(browser);
	const picked = bob.locator('.select-tap[aria-checked="true"]');
	await expect(picked).toHaveCount(1);

	await answerNext(bob, 'join-council', 409, 'not just yet');
	const reread = bob.waitForResponse((r) => isTableRead(r.url()));
	await join.click();
	await reread;
	await expect(join).toBeEnabled(); // busy until the load is on the page
	await expect(bob.getByText('not just yet')).toBeVisible();
	await expect(picked).toHaveCount(1);
	await expect(join).toBeEnabled();

	await actOK(g, 'carol', planID, 'decline-council');
	await expect(bob.locator('.choices-note', { hasText: 'Declined' })).toBeVisible();
	await expect(picked).toHaveCount(1);
	await expect(join).toBeEnabled();
});

test('the addendum’s chosen connector and words stay through a refusal', async ({ browser }) => {
	const { g, planID } = await resolvingDecree(browser, { powerOrder: 'alice-last', viewport: PHONE });
	track(g.gameID);
	await actOK(g, 'alice', planID, 'start-debate', { text: 'No private armies within the capital.' });
	const { roll } = await actOK(g, 'bob', planID, 'call-roll');
	await forceAndSettle(g, planID, roll.id, 'mar');
	await actOK(g, 'carol', planID, 'skip-amend');
	await actOK(g, 'bob', planID, 'skip-amend');
	const bob = await g.ctx.bob.newPage(); // the signatory
	await visitTable(bob, g.gameID);
	const but = bob.getByRole('button', { name: 'but', exact: true });
	const words = bob.getByPlaceholder('a simple phrase.');
	await but.click();
	await words.fill('the city watch keeps its pikes.');

	await answerNext(bob, 'set-addendum', 409, 'not just yet');
	const reread = bob.waitForResponse((r) => isTableRead(r.url()));
	await bob.getByRole('button', { name: 'Place addendum' }).click();
	await reread;
	await expect(bob.getByRole('button', { name: 'Place addendum' })).toBeEnabled();
	await expect(bob.getByText('not just yet')).toBeVisible();
	await expect(but).toHaveAttribute('aria-pressed', 'true');
	await expect(words).toHaveValue('the city watch keeps its pikes.');
});

test('a picked asset whose card goes is dropped, and the other cards open again', async ({ browser }) => {
	const { g, planID, bob, join } = await bobPicking(browser);
	const spare = await spareAsset(g, 'bob');
	const others = bob.locator('.select-tap[aria-checked="false"]');
	await expect(others.first()).toBeDisabled(); // one seat, one pick

	// The picked asset is leveraged elsewhere while bob still owes the decision: its card goes.
	const res = await g.ctx.bob.request.post(`/api/dev/assets/${spare.id}/leverage`);
	expect(res.ok(), `leverage failed: ${await res.text()}`).toBeTruthy();
	await expect(bob.locator('.card', { hasText: spare.name }).getByRole('checkbox')).toHaveCount(0);
	await expect(join).toBeDisabled();
	await expect(others.first()).toBeEnabled();
	expect((await decreeState(g, planID)).signatory_player_ids).toEqual([g.ids.alice]);
});
