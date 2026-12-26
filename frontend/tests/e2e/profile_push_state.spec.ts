import { test, expect } from './fixtures';

// The profile page reads the notification row's state with getPushState, which
// ends in pushManager.getSubscription(). If that read rejects, the promise must
// be caught: an unhandled rejection is an exception nothing caught, and the
// fixtures fail the test for it (fixtures.ts, item 2). This stubs the read to
// reject and checks the profile still loads without one escaping.

const tag = Math.random().toString(36).slice(2, 6);
const username = `ps${tag}`;

test('a failed push-state read does not escape the profile load', async ({ page }) => {
	await page.addInitScript(() => {
		const w = window as unknown as { __pushReads: number };
		w.__pushReads = 0;
		PushManager.prototype.getSubscription = () => {
			w.__pushReads++;
			return Promise.reject(new Error('push service unavailable'));
		};
	});

	const login = await page.context().request.post(`/api/dev/login?username=${username}`);
	expect(login.ok(), 'dev-login failed').toBeTruthy();

	await page.goto('/profile');
	await expect(page.getByText(username).first()).toBeVisible();

	// The stub ran, so the rejecting read was really on the page's path.
	await expect
		.poll(() => page.evaluate(() => (window as unknown as { __pushReads: number }).__pushReads))
		.toBeGreaterThan(0);
	// Nothing was ever read, so the section offers to turn the device on rather than stay blank.
	await expect(page.getByText('Reminders: Off')).toBeVisible();
});
