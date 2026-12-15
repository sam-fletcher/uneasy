import { test, expect, type Page } from './fixtures';
import { createServer } from 'node:net';
import { cleanupGameAfterEach } from './helpers';
import { claimTile, openSeededChoosing } from './helpers/prologue_claim';

// A phone that slept while others claimed must show their claims once the socket is back, without a
// reload. The table page's resync after a reconnect moves only the round store; the Prologue's own claims
// are PrologueView's, so the page tells it to read them again (PrologueChannel.resync). Without that, the
// tile stayed unclaimed on the sleeper's screen until a reload or a refused claim.
//
// The socket is cut the way connection_notice.spec.ts cuts it (see its header for why setOffline does
// not): an init script wraps WebSocket so the spec can close the page's sockets and refuse the reconnects.
// The page's timers run on Playwright's fake clock, so the reconnect backoff costs no real seconds.

const track = cleanupGameAfterEach();
const PHONE = { width: 375, height: 812 };

interface SocketControl {
	sockets: WebSocket[];
	blocked: boolean;
}
declare global {
	interface Window {
		__sockets: SocketControl;
	}
}

async function deadPort(): Promise<number> {
	const server = createServer();
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	const port = (server.address() as { port: number }).port;
	await new Promise<void>((resolve) => server.close(() => resolve()));
	return port;
}

async function watchSockets(page: Page) {
	const port = await deadPort();
	await page.addInitScript((dead: number) => {
		const Real = window.WebSocket;
		const control: SocketControl = { sockets: [], blocked: false };
		window.__sockets = control;
		window.WebSocket = new Proxy(Real, {
			construct(target, args: [string | URL, (string | string[])?]) {
				const [url, protocols] = args;
				const socket = new target(control.blocked ? `wss://127.0.0.1:${dead}/` : url, protocols);
				control.sockets.push(socket);
				return socket;
			},
		});
	}, port);
}

const openSockets = (page: Page) =>
	page.evaluate(() => window.__sockets.sockets.filter((s) => s.readyState === WebSocket.OPEN).length);

test("a claim made while the socket was down shows on the sleeper's tiles once it is back", async ({ browser }) => {
	const { gameID, seats } = await openSeededChoosing(browser, track, PHONE, { round: 1, claims: 0 });
	const { alice, bob } = seats;
	await bob.page.clock.install();
	await watchSockets(bob.page);
	// eslint-disable-next-line no-restricted-syntax -- the page clock is installed, which fakes the frames tableDrawn waits on
	await bob.page.goto(`/table/${gameID}`);
	await expect.poll(() => openSockets(bob.page)).toBe(1);

	const sheets = await (await alice.ctx.request.get(`/api/tables/${gameID}/prologue/sheets`)).json();
	const sheet = sheets.sheets.find((s: { type: string }) => s.type === 'hailing_from');
	const choice = sheet.choices[0];
	await bob.page.getByRole('button', { name: new RegExp(`^${sheet.display_name}`) }).click();
	const tile = bob.page.locator(`[data-tile-key="hailing_from::${choice.id}"]`);
	await expect(tile).toBeVisible();
	await expect(tile).not.toHaveClass(/claimed/);

	// bob's phone goes quiet; alice claims the tile meanwhile, so no event reaches him.
	await bob.page.evaluate(() => {
		window.__sockets.blocked = true;
		for (const s of window.__sockets.sockets) s.close();
	});
	await expect.poll(() => openSockets(bob.page)).toBe(0);
	await claimTile(alice.ctx.request, gameID, alice.id, 'hailing_from', choice.name, 'asleep');
	await expect(tile).not.toHaveClass(/claimed/); // still unclaimed on his screen: nothing could reach it

	// The connection returns; the retry finds it by itself, and the resync reads the claims again.
	await bob.page.evaluate(() => {
		window.__sockets.blocked = false;
	});
	await bob.page.clock.runFor(30_000);
	await expect(tile).toHaveClass(/claimed/, { timeout: 10_000 });
	await expect(tile).toContainText('alice');

	await alice.ctx.close();
	await bob.ctx.close();
});
