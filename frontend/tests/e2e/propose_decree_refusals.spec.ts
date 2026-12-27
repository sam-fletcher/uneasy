import { test, expect, type Page } from './fixtures';
import { cleanupGameAfterEach, visitTable } from './helpers';
import {
	actOK,
	closeContextsAfterEach,
	decreeState,
	forceAndSettle,
	pickCard,
	resolvingDecree,
	spareAsset,
} from './helpers/propose_decree';

// What a decree's page does when the server says no. A refusal (a 4xx) may be news the page missed, so it
// reads the plan again; its line stays while the step it was about is in front, and goes when that step does.
// A server failure keeps the form and the text and reads nothing.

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

const isPlansRead = (url: string) => /\/api\/tables\/\d+\/plans$/.test(url);

test('a refusal rereads the plan: a page that missed the move goes to the step it is now at', async ({ browser }) => {
	const { g, planID, carol, words, submit } = await carolAmending(browser, { deaf: true });
	await words.fill('No private armies, anywhere.');
	// carol takes her turn on another device, and this page hears nothing of it.
	await deafen(carol);
	await actOK(g, 'carol', planID, 'skip-amend');
	await expect(submit).toBeEnabled();

	await answerNext(carol, 'amend-decree', 409, NOT_YET);
	await submit.click();

	// bob's turn now: her form is gone, and the refusal's line went with the step it was about. (The page holds
	// a read of the plans for the row state it never hears, up to lib/handOff's 3s.)
	// The form first: the button reads "…" while its request is out, so its name is gone at once.
	await expect(words).toHaveCount(0, { timeout: 10_000 });
	await expect(submit).toHaveCount(0);
	await expect(carol.getByText(NOT_YET)).toHaveCount(0);
});

test('a refusal keeps its line and the typed text while the step is in front; a failure rereads nothing', async ({
	browser,
}) => {
	const { carol, words, submit } = await carolAmending(browser);
	await words.fill('No private armies, anywhere.');

	await answerNext(carol, 'amend-decree', 409, NOT_YET);
	const reread = carol.waitForResponse((r) => isPlansRead(r.url()));
	await submit.click();
	await reread;
	await expect(carol.getByText(NOT_YET)).toBeVisible();
	await expect(words).toHaveValue('No private armies, anywhere.');

	let reads = 0;
	carol.on('request', (r) => {
		if (isPlansRead(r.url())) reads++;
	});
	await answerNext(carol, 'amend-decree', 500, 'could not save amendment');
	await submit.click();
	await expect(carol.getByText('could not save amendment')).toBeVisible();
	await expect(carol.getByText(NOT_YET)).toHaveCount(0);
	await expect(words).toHaveValue('No private armies, anywhere.');
	expect(reads, 'a server failure reads nothing again').toBe(0);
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
	const reread = bob.waitForResponse((r) => isPlansRead(r.url()));
	await join.click();
	await reread;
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
	const reread = bob.waitForResponse((r) => isPlansRead(r.url()));
	await bob.getByRole('button', { name: 'Place addendum' }).click();
	await reread;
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
