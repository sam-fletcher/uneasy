import { expect, type Page } from '../fixtures';

// An answer lost inside the page: `fetch` reaches the server, the server finishes, and the
// promise then rejects as it does with no network. A cut request would log a console.error the
// fixtures fail on.

export const OFFLINE = 'Could not reach the server — check your connection and try again.';

type Switches = {
	__lose: number;
	__losePattern: string;
	__holdLost: boolean;
	__deliver: boolean;
	__release: (() => void) | null;
	__relay: number;
	__postFromTest: (
		url: string,
		body: string,
		headers: Record<string, string>,
	) => Promise<{ status: number; body: string }>;
	__block: string | null;
	__sockets: WebSocket[];
};

/** What happens on the server between a page's tap and its relayed POST (relayNext). */
const beforeRelay = new WeakMap<Page, () => Promise<void>>();
/** The status of each page's last relayed answer, once the server has given it. */
const relayed = new WeakMap<Page, number>();

/** Loses the answer of a POST on request (loseNext), and makes the page deaf to the live events
 *  whose type matches `blind`. Set up before the page loads. */
export async function flakyAnswers(page: Page, blind: string) {
	await page.exposeFunction('__postFromTest', async (url: string, body: string, headers: Record<string, string>) => {
		await beforeRelay.get(page)?.();
		const res = await page.request.post(url, {
			data: body,
			headers: { 'content-type': 'application/json', ...headers },
		});
		relayed.set(page, res.status());
		return { status: res.status(), body: await res.text() };
	});
	await page.addInitScript((blindTo) => {
		const w = window as unknown as Switches;
		w.__lose = 0;
		w.__losePattern = '';
		w.__holdLost = false;
		w.__deliver = false;
		w.__release = null;
		w.__relay = 0;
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
			if (w.__relay > 0 && init?.method === 'POST' && new RegExp(w.__losePattern).test(url)) {
				w.__relay--;
				// The page's own headers go too: a keyed move's request id is one.
				const headers = Object.fromEntries(new Headers(init.headers));
				const answer = await w.__postFromTest(new URL(url, location.href).href, String(init.body ?? ''), headers);
				return new Response(answer.body, { status: answer.status, headers: { 'content-type': 'application/json' } });
			}
			const res = await real(input, init);
			if (w.__lose > 0 && init?.method === 'POST' && new RegExp(w.__losePattern).test(url)) {
				w.__lose--;
				// Hold the answer until the test lets it through.
				if (w.__holdLost) await new Promise<void>((done) => (w.__release = done));
				if (w.__deliver) return res;
				await res.text();
				throw new TypeError('Failed to fetch');
			}
			return res;
		};
	}, blind);
}

/** From now on the page hears no live event: its socket stays up and brings nothing. */
export const goDeaf = (page: Page) => page.evaluate(() => void ((window as unknown as Switches).__block = '.'));

/** Loses the answer of the next POST to `pattern`; with `hold`, it stays out (the player is waiting, and can
 *  keep typing) until `releaseLost`. */
export const loseNext = (page: Page, pattern: RegExp, hold = false) =>
	page.evaluate(
		([p, h]) => {
			const w = window as unknown as Switches;
			w.__losePattern = p as string;
			w.__holdLost = h as boolean;
			w.__deliver = false;
			w.__lose = 1;
		},
		[pattern.source, hold],
	);

/** A slow answer: the server takes the next POST to `pattern`, and the page hears nothing back until
 *  `releaseLost`. */
export const holdNext = (page: Page, pattern: RegExp) =>
	page.evaluate((p) => {
		const w = window as unknown as Switches;
		w.__losePattern = p;
		w.__holdLost = true;
		w.__deliver = true;
		w.__lose = 1;
	}, pattern.source);

/** Sends the next POST to `pattern` from the test instead of the page, and hands the page the server's answer:
 *  the page gets the real status and body, and Chrome logs no failed load for a refusal. `first` runs after
 *  the tap and before the request is sent: the move that beats it. */
export const relayNext = (page: Page, pattern: RegExp, first?: () => Promise<void>) => {
	if (first) beforeRelay.set(page, first);
	else beforeRelay.delete(page);
	return page.evaluate((p) => {
		const w = window as unknown as Switches;
		w.__losePattern = p;
		w.__relay = 1;
	}, pattern.source);
};

/** The status of the answer to the page's relayed POST; undefined until there is one. */
export const relayedStatus = (page: Page) => relayed.get(page);

export const releaseLost = async (page: Page) => {
	await expect.poll(() => page.evaluate(() => !!(window as unknown as Switches).__release)).toBe(true);
	await page.evaluate(() => {
		const w = window as unknown as Switches;
		w.__release!();
		w.__release = null;
	});
};

/** Closes the page's sockets: it reconnects, and catches the chat up as it does after a dropped connection. */
export const dropSockets = (page: Page) =>
	page.evaluate(() => (window as unknown as Switches).__sockets.forEach((ws) => ws.close()));

/** Answers the page's next POST to `pattern` inside the page, with `status`: the server never sees it, and
 *  Chrome logs no failed load. */
export const answerNext = (page: Page, pattern: RegExp, status: number, error: string) =>
	page.evaluate(
		([p, s, e]) => {
			const real = window.fetch;
			window.fetch = async (input, init) => {
				const url = input instanceof Request ? input.url : String(input);
				if (init?.method !== 'POST' || !new RegExp(p as string).test(url)) return real.call(window, input, init);
				window.fetch = real;
				const headers = { 'content-type': 'application/json' };
				return new Response(JSON.stringify({ error: e }), { status: s as number, headers });
			};
		},
		[pattern.source, status, error],
	);

/** The page's next POST to `pattern` never reaches the server: it fails as with no network, at once or, with
 *  `hold`, at `releaseLost`. */
export const dropNext = (page: Page, pattern: RegExp, hold = false) =>
	page.evaluate(
		([p, h]) => {
			const real = window.fetch;
			window.fetch = async (input, init) => {
				const url = input instanceof Request ? input.url : String(input);
				if (init?.method !== 'POST' || !new RegExp(p as string).test(url)) return real.call(window, input, init);
				window.fetch = real;
				if (h) await new Promise<void>((done) => ((window as unknown as Switches).__release = done));
				throw new TypeError('Failed to fetch');
			};
		},
		[pattern.source, hold],
	);
