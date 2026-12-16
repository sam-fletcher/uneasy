import { expect, type Page } from '../fixtures';

// An answer lost inside the page: `fetch` reaches the server, the server finishes, and the
// promise then rejects as it does with no network. A cut request would log a console.error the
// fixtures fail on.

export const OFFLINE = 'Could not reach the server — check your connection and try again.';

type Switches = {
	__lose: number;
	__losePattern: string;
	__holdLost: boolean;
	__release: (() => void) | null;
	__block: string | null;
	__sockets: WebSocket[];
};

/** Loses the answer of a POST on request (loseNext), and makes the page deaf to the live events
 *  whose type matches `blind`. Set up before the page loads. */
export async function flakyAnswers(page: Page, blind: string) {
	await page.addInitScript((blindTo) => {
		const w = window as unknown as Switches;
		w.__lose = 0;
		w.__losePattern = '';
		w.__holdLost = false;
		w.__release = null;
		w.__sockets = [];
		w.__block = blindTo;
		window.WebSocket = new Proxy(window.WebSocket, {
			construct(target, args: [string | URL, (string | string[])?]) {
				const socket = new target(...args);
				w.__sockets.push(socket);
				// First listener on the socket, so it runs before the app's own and can stop them.
				socket.addEventListener('message', (ev) => {
					if (w.__block && typeof ev.data === 'string' && new RegExp(w.__block).test(ev.data.slice(0, 120))) {
						ev.stopImmediatePropagation();
					}
				});
				return socket;
			},
		});
		const real = window.fetch.bind(window);
		window.fetch = async (input, init) => {
			const url = input instanceof Request ? input.url : String(input);
			const res = await real(input, init);
			if (w.__lose > 0 && init?.method === 'POST' && new RegExp(w.__losePattern).test(url)) {
				w.__lose--;
				await res.text();
				// Hold the lost answer until the test lets the player see the error.
				if (w.__holdLost) await new Promise<void>((done) => (w.__release = done));
				throw new TypeError('Failed to fetch');
			}
			return res;
		};
	}, blind);
}

/** Loses the answer of the next POST to `pattern`; with `hold`, it stays out (the player is waiting, and can
 *  keep typing) until `releaseLost`. */
export const loseNext = (page: Page, pattern: RegExp, hold = false) =>
	page.evaluate(
		([p, h]) => {
			const w = window as unknown as Switches;
			w.__losePattern = p as string;
			w.__holdLost = h as boolean;
			w.__lose = 1;
		},
		[pattern.source, hold],
	);

export const releaseLost = async (page: Page) => {
	await expect.poll(() => page.evaluate(() => !!(window as unknown as Switches).__release)).toBe(true);
	await page.evaluate(() => (window as unknown as Switches).__release!());
};

/** Closes the page's sockets: it reconnects, and catches the chat up as it does after a dropped connection. */
export const dropSockets = (page: Page) =>
	page.evaluate(() => (window as unknown as Switches).__sockets.forEach((ws) => ws.close()));
