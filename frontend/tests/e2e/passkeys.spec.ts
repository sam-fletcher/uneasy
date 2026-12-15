import { test, expect, type Page } from './fixtures';
import { E2E } from './baseUrl';

// Passkeys on the entry screen and Profile (handler/passkeys.go,
// lib/passkey.ts), with Chrome's virtual authenticator standing in for Face ID.
// It behaves as a phone's built-in passkey store does: it keeps the passkey,
// "verifies" the user without a prompt, and answers the page's
// isUserVerifyingPlatformAuthenticatorAvailable() with yes, so the entry screen
// leads with passkeys as it would on an iPhone.
//
// What this can't show: Safari, the iOS sheet, or the home-screen app's
// separate login. Those need a real iPhone (the PR says which were checked).
//
// Each passkey button's tap is a "begin" call, and the server allows ten
// sign-in calls a minute per IP (cmd/server/main.go credentialRateLimit). This
// spec makes seven, so running it again within a minute meets "too many
// attempts — wait a minute". Restarting the server clears the count.

/** Gives the page a device that keeps passkeys. Call before the first goto. */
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

/** Makes the browser's passkey prompts wait forever, as a password manager's
 *  can: 1Password took a login over on a site where it held no passkey, asked
 *  to be unlocked, and never answered. It replaces navigator.credentials' own
 *  calls just as such an extension does. Call before the first goto. */
async function stallPasskeyPrompts(page: Page) {
	await page.addInitScript(() => {
		const never = () => new Promise<never>(() => {});
		navigator.credentials.get = never;
		navigator.credentials.create = never;
	});
}

// Player names are capped at 20 characters.
const freshName = () => `pk${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`;

test.describe('passkeys', () => {
	test('a new player signs up with a passkey, then logs back in with it', async ({ page }) => {
		await addDevicePasskeyStore(page);
		const name = freshName();

		await page.goto(`${E2E}/?mode=signup`);
		// Passkey-first: the name, one filled button, and no password field.
		await expect(page.getByRole('button', { name: 'Sign up with a passkey' })).toBeVisible();
		await expect(page.getByLabel('Password')).toHaveCount(0);
		await page.getByLabel('Player name').fill(name);
		await page.getByRole('button', { name: 'Sign up with a passkey' }).click();
		await page.waitForURL('**/profile');

		// No password, one passkey, and that passkey can't be removed.
		await expect(page.getByText('Not set')).toBeVisible();
		await expect(page.getByText(/^Added\s+/)).toHaveCount(1);
		await expect(page.getByRole('button', { name: 'Remove passkey' })).toHaveAttribute('aria-disabled', 'true');
		await expect(page.getByText('This is your only way to log in. Add a password before removing it.')).toBeVisible();

		await page.getByRole('button', { name: 'Log out' }).click();
		await page.waitForURL(`${E2E}/`);

		// Log in: no name typed.
		await page.getByRole('button', { name: 'Log in with a passkey' }).click();
		await page.waitForURL('**/profile');
		await expect(page.getByText(name, { exact: true })).toBeVisible();
		await expect(page.getByText(/last\s+used\s+today/)).toBeVisible();
	});

	test('a device that already holds the passkey says so, and a password frees the last one', async ({ page }) => {
		await addDevicePasskeyStore(page);
		await page.goto(`${E2E}/?mode=signup`);
		await page.getByLabel('Player name').fill(freshName());
		await page.getByRole('button', { name: 'Sign up with a passkey' }).click();
		await page.waitForURL('**/profile');

		// The account's passkey is on the exclude list, so this device refuses a second.
		await page.getByRole('button', { name: 'Add a passkey' }).click();
		await expect(page.getByText('This device already has a passkey for your account.')).toBeVisible();

		await page.getByRole('button', { name: 'Add a password' }).click();
		await page.getByLabel('New password').fill('elsinore');
		await page.getByRole('button', { name: 'Save' }).click();
		await expect(page.getByText('Password added.')).toBeVisible();

		await page.getByRole('button', { name: 'Remove passkey' }).click();
		await expect(page.getByText('Passkey removed.')).toBeVisible();
		await expect(page.getByText('None yet')).toBeVisible();
	});

	test('sign up can still use a password', async ({ page }) => {
		await addDevicePasskeyStore(page);
		await page.goto(`${E2E}/?mode=signup`);
		await page.getByRole('button', { name: 'Use a password instead' }).click();
		await expect(page.getByLabel('Password')).toBeVisible();
		await expect(page.getByRole('button', { name: 'Sign up', exact: true })).toBeVisible();
		await page.getByRole('button', { name: 'Use a passkey instead' }).click();
		await expect(page.getByLabel('Password')).toHaveCount(0);
	});

	test('a passkey prompt that never answers can be cancelled, on Log in and Sign up', async ({ page }) => {
		await addDevicePasskeyStore(page); // so Sign up leads with a passkey
		await stallPasskeyPrompts(page);
		await page.goto(`${E2E}/`);

		await page.getByRole('button', { name: 'Log in with a passkey' }).click();
		await expect(page.getByRole('button', { name: 'Logging in…' })).toBeDisabled();
		await page.getByRole('button', { name: 'Cancel' }).click();
		// Back as it was, with no error: the player chose to stop.
		await expect(page.getByRole('button', { name: 'Log in with a passkey' })).toBeEnabled();
		await expect(page.getByLabel('Password')).toBeEnabled();
		await expect(page.getByRole('button', { name: 'Cancel' })).toHaveCount(0);
		await expect(page.getByText('No passkey was used')).toHaveCount(0);

		await page.getByRole('tab', { name: 'Sign up' }).click();
		await page.getByLabel('Player name').fill(freshName());
		await page.getByRole('button', { name: 'Sign up with a passkey' }).click();
		await expect(page.getByRole('button', { name: 'Creating…' })).toBeDisabled();
		await page.getByRole('button', { name: 'Cancel' }).click();
		await expect(page.getByRole('button', { name: 'Sign up with a passkey' })).toBeEnabled();
		await expect(page.getByRole('button', { name: 'Use a password instead' })).toBeEnabled();
		await expect(page.getByText('No passkey was made')).toHaveCount(0);
	});

	test("Profile's Add a passkey can be cancelled when the prompt never answers", async ({ page }) => {
		await stallPasskeyPrompts(page);
		await page.request.post(`${E2E}/api/dev/login?username=${freshName()}`);
		await page.goto(`${E2E}/profile`);

		await page.getByRole('button', { name: 'Add a passkey' }).click();
		await page.getByRole('button', { name: 'Cancel' }).click();
		await expect(page.getByRole('button', { name: 'Add a passkey' })).toBeEnabled();
		await expect(page.getByRole('button', { name: 'Cancel' })).toHaveCount(0);
		await expect(page.getByText('No passkey was made')).toHaveCount(0);
	});
});
