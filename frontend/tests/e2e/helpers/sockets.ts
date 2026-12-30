import { createServer } from 'node:net';
import type { Page } from '@playwright/test';
import { expect } from '../fixtures';

// Cutting a page's live socket for real, and bringing it back, the way connection_notice.spec.ts and
// prologue_reconnect.spec.ts do (their headers say why Playwright's setOffline does not): an init script
// wraps WebSocket so the spec can close the page's sockets and point the reconnects at a port nothing
// listens on. ws.ts, the page and the server are untouched. The page's timers run on Playwright's fake
// clock, so the reconnect backoff costs no real seconds: install the clock before the page loads.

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

/** Install on a fresh page, after `page.clock.install()` and before `goto`. */
export async function watchSockets(page: Page): Promise<void> {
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

export const openSockets = (page: Page) =>
	page.evaluate(() => window.__sockets.sockets.filter((s) => s.readyState === WebSocket.OPEN).length);

/** The page's socket goes away, and every reconnect fails until `bringBack`. Fails the test if a socket is
 *  still open afterwards, so no spec goes on with a page that was never cut. */
export async function cutSocket(page: Page): Promise<void> {
	await page.evaluate(() => {
		window.__sockets.blocked = true;
		for (const s of window.__sockets.sockets) s.close();
	});
	await expect.poll(() => openSockets(page), { message: 'the socket is cut' }).toBe(0);
}

/** The connection returns; the page's own retry finds it (the fake clock runs the backoff at once). */
export async function bringBack(page: Page): Promise<void> {
	await page.evaluate(() => {
		window.__sockets.blocked = false;
	});
	await page.clock.runFor(30_000);
}

// Making a read fail the way a dropped connection does, from inside the page: `fetch` rejects as it does
// with no network. Cutting the request at the browser instead makes Chrome log a console.error the
// fixtures would need an allow-list line for (lost_connection.spec.ts says the same).
declare global {
	interface Window {
		__failLeft: number;
	}
}

/** Install on a fresh page before `goto`. Requests whose URL matches `urlPattern` fail while `failNext` has some left. */
export async function failableReads(page: Page, urlPattern: RegExp): Promise<void> {
	await page.addInitScript((source) => {
		window.__failLeft = 0;
		const real = window.fetch.bind(window);
		window.fetch = (input, init) => {
			const url = input instanceof Request ? input.url : String(input);
			const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
			if (method === 'GET' && window.__failLeft > 0 && new RegExp(source).test(url)) {
				window.__failLeft--;
				return Promise.reject(new TypeError('Failed to fetch'));
			}
			return real(input, init);
		};
	}, urlPattern.source);
}

/** The next `count` matching reads fail; the ones after succeed. */
export const failNext = (page: Page, count: number) =>
	page.evaluate((n) => {
		window.__failLeft = n;
	}, count);

/**
 * Holds the answers to matching GETs back, the way roll_held_reads.spec.ts does: the server answers when the
 * request is made, and the page hears the answer only when `release` lets it, so the answer is older than
 * whatever happens meanwhile. Not armed until `arm(true)`; POSTs are never held.
 */
export async function holdReads(page: Page, urlPattern: RegExp) {
	const waiting: (() => void)[] = [];
	let armed = false;
	await page.route(urlPattern, async (route) => {
		if (!armed || route.request().method() !== 'GET') return route.continue();
		const answer = await route.fetch();
		// Disarmed while the server was answering: nobody would come to release it.
		if (armed) await new Promise<void>((open) => waiting.push(open));
		await route.fulfill({ response: answer });
	});
	return {
		arm: (on: boolean) => (armed = on),
		held: () => waiting.length,
		/** Lets the oldest held answer through. */
		release: () => waiting.shift()?.(),
	};
}

/** A socket that can be made to bring nothing while it stays open. Install before the page loads. */
export async function mutableSocket(page: Page) {
	let muted = false;
	await page.routeWebSocket(/\/ws(\?.*)?$/, (ws) => {
		const server = ws.connectToServer();
		server.onMessage((m) => {
			if (!muted) ws.send(m);
		});
		ws.onMessage((m) => server.send(m));
	});
	return (on: boolean) => {
		muted = on;
	};
}
export type Mute = Awaited<ReturnType<typeof mutableSocket>>;

/** Row states reach this page without what may be prepared (`plan_eligibility`), as when the server could not
 *  read it, so the preparation step asks for its own. Install before `goto`. */
export async function withoutSentEligibility(page: Page, when: () => boolean = () => true): Promise<void> {
	await page.route(/\/api\/tables\/\d+\/state$/, async (route) => {
		const response = await route.fetch();
		const body = await response.json();
		if (when()) delete body.row_state?.plan_eligibility;
		await route.fulfill({ response, json: body });
	});
	await page.routeWebSocket(/\/ws(\?.*)?$/, (socket) => {
		const server = socket.connectToServer();
		server.onMessage((message) => {
			const frame = JSON.parse(String(message));
			for (const e of frame.payload?.events ?? [frame]) if (when()) delete e.payload?.row_state?.plan_eligibility;
			socket.send(JSON.stringify(frame));
		});
	});
}
