import { test, expect, expectFailedRequest, type Page } from './fixtures';
import { cleanupGameAfterEach } from './helpers';
import { playerContext } from './helpers/endgame';
import { E2E } from './baseUrl';

// Join links (routes/join/[code]): the link a lobby's Invite shares seats
// whoever opens it (owner, 2026-12-04). A signed-out friend is sent to Sign up
// with the link kept in ?next=, and comes back seated. The server takes joins
// only in the lobby, so a link to a game under way says so instead.

const track = cleanupGameAfterEach();

// Chrome's virtual authenticator, standing in for a phone's Face ID (as in
// passkeys.spec.ts), so Sign up leads with a passkey as it would on an iPhone.
async function addDevicePasskeyStore(page: Page) {
	const cdp = await page.context().newCDPSession(page);
	await cdp.send('WebAuthn.enable');
	await cdp.send('WebAuthn.addVirtualAuthenticator', {
		options: {
			protocol: 'ctap2',
			transport: 'internal',
			hasResidentKey: true,
			hasUserVerification: true,
			isUserVerified: true,
			automaticPresenceSimulation: true,
		},
	});
}

// Player names are capped at 20 characters.
const freshName = () => `jl${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`;

test('a signed-out friend opens the link, signs up with a passkey, and lands seated', async ({ browser }) => {
	const aliceCtx = await playerContext(browser, 'alice');
	const { game } = await (await aliceCtx.request.post('/api/tables')).json();
	track(game.id);

	const friendCtx = await browser.newContext({ baseURL: E2E, viewport: { width: 375, height: 812 } });
	const friend = await friendCtx.newPage();
	await addDevicePasskeyStore(friend);
	const name = freshName();

	// The friend was on the entry screen before tapping the link, so Back has
	// somewhere of this site's to go once they're seated.
	await friend.goto('/');

	// Signed out: Sign up, with the reason, and the link kept in the address.
	await friend.goto(`/join/${game.join_code}`);
	await friend.waitForURL((u) => u.pathname === '/' && u.searchParams.get('next') === `/join/${game.join_code}`);
	await expect(friend.getByText('Sign up or log in to take your seat at the table.')).toBeVisible();
	await expect(friend.getByRole('tab', { name: 'Sign up' })).toHaveAttribute('aria-selected', 'true');

	// A wrong turn on the way doesn't lose the link: switching tabs keeps it.
	await friend.getByRole('tab', { name: 'Log in' }).click();
	await friend.getByRole('tab', { name: 'Sign up' }).click();

	await friend.getByLabel('Player name').fill(name);
	await friend.getByRole('button', { name: 'Sign up with a passkey' }).click();
	await friend.waitForURL(`**/table/${game.id}`);

	// Seated: the server has them, and the host's lobby can start.
	const { players } = await (await aliceCtx.request.get(`/api/tables/${game.id}`)).json();
	expect(players.map((p: { display_name: string }) => p.display_name)).toEqual(['alice', name]);
	await expect(friend.getByRole('button', { name: 'Invite friends' })).toBeVisible();

	// Back leaves the table for the page before the link. Each step on the way
	// replaced the one before, so Back doesn't reach the sign-up form, which
	// would only bounce them forward through the link to the table again.
	await friend.goBack();
	await friend.waitForURL('**/profile');

	// Opening the link again, now seated, just opens the table.
	await friend.goto(`/join/${game.join_code}`);
	await friend.waitForURL(`**/table/${game.id}`);

	await Promise.all([aliceCtx.close(), friendCtx.close()]);
});

test('a link to a game under way, or to no table, says why and offers your tables', async ({ browser }) => {
	const aliceCtx = await playerContext(browser, 'alice');
	const bobCtx = await playerContext(browser, 'bob');
	const carolCtx = await playerContext(browser, 'carol');
	const { game } = await (await aliceCtx.request.post('/api/tables')).json();
	track(game.id);
	expect((await bobCtx.request.post('/api/tables/join', { data: { join_code: game.join_code } })).ok()).toBeTruthy();
	expect((await aliceCtx.request.post(`/api/tables/${game.id}/start-prologue`)).ok()).toBeTruthy();

	// Carol was never seated: the lobby is closed.
	const carol = await carolCtx.newPage();
	expectFailedRequest({ status: 409, path: /\/api\/tables\/join$/ });
	await carol.goto(`/join/${game.join_code}`);
	await expect(carol.getByText('This game has already started, so no one new can join.')).toBeVisible();
	await expect(carol.getByRole('button', { name: 'Try again' })).toHaveCount(0);
	await carol.getByRole('link', { name: 'Your tables' }).click();
	await carol.waitForURL('**/profile');

	// A code that names no table.
	expectFailedRequest({ status: 404, path: /\/api\/tables\/join$/ });
	await carol.goto('/join/ZZZZZZ');
	await expect(carol.getByText('No table has this code. Check the link, or ask for a new one.')).toBeVisible();

	// Bob is seated, so the same link still takes him to his table.
	const bob = await bobCtx.newPage();
	await bob.goto(`/join/${game.join_code}`);
	await bob.waitForURL(`**/table/${game.id}`);

	await Promise.all([aliceCtx.close(), bobCtx.close(), carolCtx.close()]);
});

test("Profile's Join box takes a pasted link and shows the code it found", async ({ browser }) => {
	const aliceCtx = await playerContext(browser, 'alice');
	const bobCtx = await playerContext(browser, 'bob');
	const { game } = await (await aliceCtx.request.post('/api/tables')).json();
	track(game.id);

	const bob = await bobCtx.newPage();
	await bob.goto('/profile');
	const box = bob.getByLabel('Join code or link');
	await box.fill(`https://uneasy.up.railway.app/join/${game.join_code}`);
	await expect(box).toHaveValue(game.join_code);
	await bob.getByRole('button', { name: 'Join', exact: true }).click();
	await bob.waitForURL(`**/table/${game.id}`);

	await Promise.all([aliceCtx.close(), bobCtx.close()]);
});
