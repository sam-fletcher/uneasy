// What a player's screen shows on every painted frame while one step hands over to the next.
//
// A step hands over in two socket messages: the content event (`scene.ended`, `plan.resolved`, …)
// and then `row_state.changed`, with the server's database work in between. `slowRowState` makes
// that gap long, and `recordFrames` reads the page on every animation frame, so a frame painted
// with half a hand-off is seen rather than hoped for.

import type { Page } from '../fixtures';

const READ_MS = 150;

export interface SocketMessage {
	type: string;
	payload: Record<string, unknown>;
}

/** A move's messages as one frame, as the server sends them to a page that asks (`?batch=1`). */
function isBatch(msg: SocketMessage): msg is SocketMessage & { payload: { events: SocketMessage[] } } {
	return msg.type === 'table.batch' && Array.isArray(msg.payload.events);
}

/**
 * Passes this page's socket messages on in order, holding each `row_state.changed` back by `ms`. Call before
 * the page loads. A server answers a request only after it has sent the row state, so this page's own POSTs
 * are not answered while a row state is held either. Its reads go out `READ_MS` late, like a round trip to
 * production: a refetch then reads the server after the change, and can land in the middle of the hand-off.
 *
 * `late` delays every message by that long, as a socket that has stalled for more than a round trip does
 * (the socket and the requests are separate connections): this page's requests and reads are then answered
 * before the messages that say the same thing.
 *
 * `rewrite` says what this page is sent for each of the server's messages (itself, unless said otherwise), for
 * an order the server produces that the spec's own route does not.
 *
 * The returned function is a promise of the next time one is held: ask before the action, await after it,
 * and the page is then between a hand-off's two messages.
 */
export async function slowRowState(
	page: Page,
	ms: number | (() => number),
	{ rewrite = (msg) => [msg], late = 0 }: { rewrite?: (msg: SocketMessage) => SocketMessage[]; late?: number } = {},
) {
	const waiting: Array<() => void> = [];
	// Resolved once no row state is on its way through.
	let delivered = Promise.resolve();
	await page.routeWebSocket(/\/ws(\?.*)?$/, (socket) => {
		const server = socket.connectToServer();
		let queue = Promise.resolve();
		server.onMessage((message) =>
			setTimeout(() => {
				const parsed = JSON.parse(String(message)) as SocketMessage;
				// A move arrives as one `table.batch` frame (ADR-010); a plain one is a frame of one.
				const events = isBatch(parsed) ? parsed.payload.events : [parsed];
				const isRowState = events.some((e) => e.type === 'row_state.changed');
				// Noted as it arrives, not when its turn comes: an answer already in hand waits for it too.
				let done = () => {};
				if (isRowState) delivered = new Promise((resolve) => (done = resolve));
				queue = queue.then(async () => {
					if (isRowState) {
						for (const resolve of waiting.splice(0)) resolve();
						await new Promise((r) => setTimeout(r, typeof ms === 'function' ? ms() : ms));
					}
					// The frame goes on whole: a batch stays one frame, so a move is never split by the proxy.
					const out = events.flatMap(rewrite);
					if (isBatch(parsed) && out.length > 0)
						socket.send(JSON.stringify({ ...parsed, payload: { ...parsed.payload, events: out } }));
					else for (const msg of out) socket.send(JSON.stringify(msg));
					done();
				});
			}, late),
		);
	});
	await page.route(/\/api\//, async (route) => {
		if (route.request().method() !== 'POST') {
			await new Promise((r) => setTimeout(r, READ_MS));
			return route.fallback();
		}
		const response = await route.fetch();
		// The server queued its row state first, so it usually arrives first: give it a moment to reach this proxy.
		await new Promise((r) => setTimeout(r, 50));
		await delivered;
		await route.fulfill({ response });
	});
	return () => new Promise<void>((resolve) => waiting.push(resolve));
}

/** Resolves once the page has painted what it was told: two frames. */
export const painted = (page: Page) =>
	page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));

export interface Frame {
	/** The step drawn in the play column: 'scene', 'setup', 'prep', 'card' (a resolving plan), 'none', or
	 *  two joined by '+'. A preparation step still asking what may be prepared reads 'prep(loading)'. */
	step: string;
	/** The open step's words are drawn grey, as a watcher's copy. */
	faded: boolean;
	/** The heading's who-line and label, and the title bar: the words on the arriving layer. */
	who: string;
	label: string;
	title: string;
	/** A watcher's copy is drawn somewhere in the column. */
	copy: boolean;
	/** The "Ping me when it's my move" row is drawn. */
	ping: boolean;
	/** What a war's takeover holds: 'vote' (the delay vote's tiles), 'reveal' (its faces turned up),
	 *  'sides' (the war itself) and 'loading', joined by '+'; 'bare' with none of them, and '' with no
	 *  takeover. */
	war: string;
	/** The words of a resolving plan's card, for a step that passes on inside one plan. */
	card: string;
	/** A war's cost of battle: how many payments are still to make, whose form is under them and what its
	 *  button reads, as "2 bob's cost of battle: Pay cost", with ' + Accept' where peace terms can be voted
	 *  on. '' with no takeover. */
	cost: string;
	/** A panel's code or a plan's step is still 'Loading…'. */
	loading: boolean;
	/** A delay vote's face tiles are drawn, inside a war's takeover or not. */
	tiles: boolean;
}

/** Records, for every painted frame from now on, what the play column shows. */
export async function recordFrames(page: Page) {
	await page.evaluate(() => {
		const w = window as unknown as { __frames: unknown[]; __recording?: number };
		const frames: unknown[] = (w.__frames = []);
		const mine = (w.__recording = (w.__recording ?? 0) + 1);
		const text = (el: Element | null) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
		const costOf = (area: Element) => {
			const form = area.querySelector('[role="group"][aria-label$="cost of battle"]');
			const owed = area.querySelectorAll('.owed-against').length;
			const vote = [...area.querySelectorAll('button')].some((b) => text(b) === 'Accept') ? ' + Accept' : '';
			return `${owed} ${form ? `${form.getAttribute('aria-label')}: ${text(form.querySelector('button.primary'))}` : 'no form'}${vote}`;
		};
		const tick = () => {
			if (w.__recording !== mine) return;
			const column = document.querySelector('.phase-column')!;
			const steps: string[] = [];
			if (column.querySelector('.scene-details')) steps.push('scene');
			if (column.querySelector('.scene-setup')) steps.push('setup');
			const prep = column.querySelector('.prep-section');
			if (prep) steps.push(prep.textContent?.includes('Checking eligibility') ? 'prep(loading)' : 'prep');
			if (column.querySelector('.plan-panel.resolving')) steps.push('card');
			const label = column.querySelector('.step-heading .step-label');
			const area = column.querySelector('.war-area');
			const war: string[] = [];
			if (area?.querySelector('.face-row')) war.push('vote');
			if (area && [...area.querySelectorAll('.choices-header')].some((el) => text(el) === 'The reveal'))
				war.push('reveal');
			if (area?.querySelector('.war-sides')) war.push('sides');
			if (area && /Loading/.test(text(area))) war.push('loading');
			frames.push({
				step: steps.join('+') || 'none',
				faded: label?.closest('[data-watching="true"]') != null,
				who: text(column.querySelector('.step-heading .who-line .layer.current')),
				label: text(column.querySelector('.step-heading .step-label .layer.current')),
				title: text(document.querySelector('.title-bar .title .layer.current')),
				copy: column.querySelector('[data-watching="true"]') !== null,
				ping: column.querySelector('a[href="/profile#notifications"]') !== null,
				war: area ? war.join('+') || 'bare' : '',
				card: text(column.querySelector('.plan-panel.resolving')),
				cost: area ? costOf(area) : '',
				loading: text(column).includes('Loading…'),
				tiles: column.querySelector('.face-row') !== null,
			});
			requestAnimationFrame(tick);
		};
		requestAnimationFrame(tick);
	});
}

export const framesOf = (page: Page) => page.evaluate(() => (window as unknown as { __frames: Frame[] }).__frames);

/** The distinct things the frames showed, in order: a run of identical frames counts once. */
export function changes<T>(frames: Frame[], read: (f: Frame) => T): T[] {
	const out: T[] = [];
	for (const f of frames) {
		const value = read(f);
		if (out.length === 0 || out[out.length - 1] !== value) out.push(value);
	}
	return out;
}
