import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	ChatOutbox,
	SEND_GIVE_UP_MS,
	SEND_TRY_MS,
	UNSENT_MAX_AGE_MS,
	VISIT_HIDDEN_MS,
	chatOutboxFor,
	type OutboxDraft,
	type OutboxPage,
	type OutboxStore,
} from './chatOutbox';
import { accountChanged, logout } from '#lib/api/accounts.js';
import { ApiError } from '#lib/api/client.js';
import type { ChatPost } from '#lib/api/types.js';

const ME = 9;

/** One browser's storage, shared by the tabs of a test. */
class Store implements OutboxStore {
	map = new Map<string, string>();
	full = false;
	ids = () => [...this.map.keys()];
	read = (id: string) => this.map.get(id) ?? null;
	write = (id: string, value: string) => {
		if (!this.full) this.map.set(id, value);
	};
	remove = (id: string) => void this.map.delete(id);
}

class Page implements OutboxPage {
	isHidden = false;
	isOnline = true;
	on: Parameters<OutboxPage['listen']>[0] | null = null;
	hidden = () => this.isHidden;
	online = () => this.isOnline;
	listen(on: Parameters<OutboxPage['listen']>[0]) {
		this.on = on;
		return () => (this.on = null);
	}
	hide() {
		this.isHidden = true;
		this.on?.visibility();
	}
	show() {
		this.isHidden = false;
		this.on?.visibility();
	}
}

interface Call {
	draft: OutboxDraft;
	signal: AbortSignal;
	/** Still waiting for its answer. */
	out: boolean;
	answer(post: ChatPost): void;
	fail(error: unknown): void;
}

/** A tab: its queue, the requests it has made and the posts it was handed back. */
function tab(store = new Store()) {
	const page = new Page();
	const calls: Call[] = [];
	const post = (draft: OutboxDraft, signal: AbortSignal) =>
		new Promise<ChatPost>((resolve, reject) => {
			const call: Call = {
				draft,
				signal,
				out: true,
				answer: (p) => ((call.out = false), resolve(p)),
				fail: (e) => ((call.out = false), reject(e)),
			};
			signal.addEventListener('abort', () => call.fail(new ApiError('no answer', 0)));
			calls.push(call);
		});
	const outbox = new ChatOutbox({ playerID: ME, post, store, page });
	const sent: ChatPost[] = [];
	outbox.onSent((p) => sent.push(p));
	return { outbox, store, page, calls, sent };
}

const draft = (id: string): OutboxDraft => ({
	id,
	words: `words of ${id}`,
	wire: `words of ${id}`,
	picks: [],
	speakingAsAssetID: null,
	voice: null,
});
const posted = (id: string, more: Partial<ChatPost> = {}) =>
	({ id: 100, author_id: ME, request_id: id, ...more }) as ChatPost;
const refusal = (status: number, words: string, code?: string) =>
	new ApiError(words, status, { error: words, ...(code && { code }) });
const noAnswer = () => new ApiError('no answer', 0);

/** Each message as "id state", "?" where it may be saved, "old" from an earlier visit. */
const states = (outbox: ChatOutbox) =>
	outbox.messages.map((m) => `${m.id} ${m.state}${m.maybeSaved ? '?' : ''}${m.earlier ? ' old' : ''}`);

/** Lets promises settle, and `ms` pass. */
const after = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => vi.useFakeTimers({ now: Date.parse('2026-12-27T12:00:00Z') }));
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('a message that gets through', () => {
	it('goes one at a time in the order written, and leaves the queue and storage', async () => {
		const { outbox, store, calls, sent } = tab();
		outbox.send(draft('a'));
		outbox.send(draft('b'));
		await after();
		expect(calls.map((c) => c.draft.id)).toEqual(['a']);
		expect(store.ids()).toEqual(['a', 'b']);

		calls[0].answer(posted('a'));
		await after();
		expect(calls.map((c) => c.draft.id)).toEqual(['a', 'b']);
		calls[1].answer(posted('b', { id: 101 }));
		await after();

		expect(states(outbox)).toEqual([]);
		expect(store.ids()).toEqual([]);
		expect(sent.map((p) => p.request_id)).toEqual(['a', 'b']);
	});

	// The panel gives the words back when a try is answered with a message since deleted.
	it('says which message the answer was to, and nothing for one a live message brought', async () => {
		const { outbox, calls } = tab();
		const answered: (string | undefined)[] = [];
		outbox.onSent((_, to) => answered.push(to?.words));
		outbox.send(draft('a'));
		await after();
		calls[0].answer(posted('a'));
		await after();
		outbox.send(draft('b'));
		outbox.seen([posted('b', { id: 101 })]);
		expect(answered).toEqual(['words of a', undefined]);
	});

	it('is settled by the live message before the answer, and the late answer starts nothing', async () => {
		const { outbox, calls, sent } = tab();
		const answered: (string | undefined)[] = [];
		outbox.onSent((_, to) => answered.push(to?.words));
		outbox.send(draft('a'));
		outbox.send(draft('b'));
		outbox.seen([posted('a')]);
		await after();
		expect(states(outbox)).toEqual(['b waiting?']);
		expect(calls.map((c) => c.draft.id)).toEqual(['a', 'b']);

		// The late answer is handed on like any other, and leaves the try that is out alone.
		calls[0].answer(posted('a'));
		await after();
		expect(sent.map((p) => p.request_id)).toEqual(['a', 'a']);
		// Its words are not offered back: the message left the queue before the answer came.
		expect(answered).toEqual([undefined, undefined]);
		expect(states(outbox)).toEqual(['b waiting?']);
		expect(calls.map((c) => c.draft.id)).toEqual(['a', 'b']);
	});

	it('is settled by the answer of a server that sends no request id', async () => {
		const { outbox, calls, sent } = tab();
		outbox.send(draft('a'));
		calls[0].answer(posted('a', { request_id: undefined }));
		await after();
		expect(states(outbox)).toEqual([]);
		expect(sent).toHaveLength(1);
	});

	it("is not settled by another player's post carrying its id", async () => {
		const { outbox } = tab();
		outbox.send(draft('a'));
		outbox.seen([posted('a', { author_id: 4 })]);
		expect(states(outbox)).toEqual(['a waiting?']);
	});

	it('says it is slow 3 seconds after the oldest tap', async () => {
		const { outbox, calls } = tab();
		const heard: boolean[] = [];
		outbox.onChange(() => heard.push(outbox.slow));
		outbox.send(draft('a'));
		await after(2_999);
		expect(outbox.slow).toBe(false);
		await after(1);
		expect(heard.at(-1)).toBe(true);
		calls[0].answer(posted('a'));
		await after();
		expect(outbox.slow).toBe(false);
	});
});

describe('a try that gets no answer', () => {
	it('is tried again with the same id, never two at once, none after 20 seconds, then stuck', async () => {
		const { outbox, calls } = tab();
		const started: number[] = [];
		const from = Date.now();
		outbox.send(draft('a'));
		outbox.send(draft('b'));
		for (let ms = 0; ms < 40_000; ms += 500) {
			if (calls.length > started.length) started.push(Date.now() - from);
			expect(calls.filter((c) => c.out).length).toBeLessThanOrEqual(1);
			await after(500);
		}
		expect(started).toEqual([0, SEND_TRY_MS + 1_000, 2 * SEND_TRY_MS + 3_000]);
		expect(calls.map((c) => c.draft.id)).toEqual(['a', 'a', 'a']);
		expect(Math.max(...started)).toBeLessThanOrEqual(SEND_GIVE_UP_MS);
		// The one behind was never tried, so it is surely not sent.
		expect(states(outbox)).toEqual(['a stuck?', 'b stuck']);
	});

	it.each([
		['a dropped connection', noAnswer()],
		["our own server's 500", refusal(500, 'The server had a problem.')],
		["a proxy's 429, without our words", new ApiError('Something went wrong', 429)],
		["a proxy's 502", new ApiError('The server had a problem', 502)],
		['a body nobody expected', new TypeError('no post')],
	])('leaves it maybe saved after %s', async (_name, error) => {
		const { outbox, calls } = tab();
		outbox.send(draft('a'));
		calls[0].fail(error);
		await after();
		expect(states(outbox)).toEqual(['a waiting?']);
		await after(1_000);
		expect(calls).toHaveLength(2);
	});

	it('makes no try while offline, and goes when the phone is back within the 20 seconds', async () => {
		const { outbox, page, calls } = tab();
		page.isOnline = false;
		outbox.send(draft('a'));
		await after(10_000);
		expect(calls).toHaveLength(0);
		page.isOnline = true;
		page.on!.online();
		expect(calls).toHaveLength(1);
	});

	it('is surely not sent after 20 seconds offline', async () => {
		const { outbox, page, calls } = tab();
		page.isOnline = false;
		outbox.send(draft('a'));
		await after(SEND_GIVE_UP_MS);
		expect(states(outbox)).toEqual(['a waiting']);
		await after(1);
		expect(states(outbox)).toEqual(['a stuck']);
		expect(calls).toHaveLength(0);
	});
});

describe('a refusal', () => {
	it('is not tried again, and holds up nothing', async () => {
		const { outbox, calls } = tab();
		outbox.send(draft('a'));
		outbox.send(draft('b'));
		calls[0].fail(refusal(400, 'The scene has ended.'));
		await after();
		expect(outbox.messages[0]).toMatchObject({ state: 'refused', reason: 'The scene has ended.', editable: true });
		expect(calls.map((c) => c.draft.id)).toEqual(['a', 'b']);
	});

	it('stays refused after an hour away, and offers no Send again', async () => {
		const { outbox, page, calls } = tab();
		outbox.send(draft('a'));
		calls[0].fail(refusal(400, 'The scene has ended.'));
		await after();
		page.hide();
		await after(VISIT_HIDDEN_MS + 1);
		page.show();
		expect(states(outbox)).toEqual(['a refused']);
	});

	it('offers no edit with no seat to send from', async () => {
		const { outbox, calls } = tab();
		outbox.send(draft('a'));
		calls[0].fail(refusal(403, "You're not a member of this table.", 'not_member'));
		await after();
		expect(outbox.messages[0]).toMatchObject({ state: 'refused', editable: false, maybeSaved: false });
	});

	it('after an unanswered try proves that none of them saved it', async () => {
		const { outbox, calls } = tab();
		outbox.send(draft('a'));
		calls[0].fail(noAnswer());
		await after(1_000);
		calls[1].fail(refusal(400, 'The scene has ended.'));
		await after();
		expect(states(outbox)).toEqual(['a refused']);
	});

	it('that comes after its message was given up on still clears the doubt', async () => {
		const { outbox, page, calls } = tab();
		outbox.send(draft('a'));
		calls[0].fail(noAnswer());
		await after(1_000);
		page.hide();
		vi.setSystemTime(Date.now() + VISIT_HIDDEN_MS + 1);
		page.show();
		expect(states(outbox)).toEqual(['a stuck? old']);
		calls[1].fail(refusal(400, 'The scene has ended.'));
		await after();
		expect(states(outbox)).toEqual(['a stuck old']);
	});

	// "Isn't yours to speak for" is a 403 too, and changing the message fixes it.
	it('a 403 with a seat refuses that message alone, even after an unanswered try', async () => {
		const { outbox, calls } = tab();
		outbox.send(draft('a'));
		outbox.send(draft('b'));
		calls[0].fail(noAnswer());
		await after(1_000);
		calls[1].fail(refusal(403, "Lady Wren isn't yours to speak for."));
		await after();
		expect(states(outbox)).toEqual(['a refused', 'b waiting?']);
		expect(outbox.messages[0].editable).toBe(true);
	});

	it.each([
		[401, 'Log in first.'],
		[401, "You're signed in as someone else now."],
	])('a %i (%s) stops the queue and keeps every message', async (status, words) => {
		const { outbox, calls } = tab();
		outbox.send(draft('a'));
		outbox.send(draft('b'));
		calls[0].fail(refusal(status, words));
		await after(SEND_GIVE_UP_MS);
		expect(states(outbox)).toEqual(['a stuck', 'b stuck']);
		expect(calls).toHaveLength(1);
		expect(outbox.messages[0].reason).toBe(words);
		outbox.sendAgain('a');
		expect(outbox.messages[0].reason).toBe('');
	});

	it('forgets why one was stuck when the page goes, since that may no longer hold', async () => {
		const store = new Store();
		const before = tab(store);
		before.outbox.send(draft('a'));
		before.calls[0].fail(refusal(401, "You're signed in as someone else now."));
		await after();
		before.outbox.stop();
		expect(tab(store).outbox.messages[0]).toMatchObject({ state: 'stuck', reason: '' });
	});

	it.each([401, 403])('a %i after an unanswered try leaves it uncertain', async (status) => {
		const { outbox, calls } = tab();
		outbox.send(draft('a'));
		calls[0].fail(noAnswer());
		await after(1_000);
		calls[1].fail(refusal(status, 'no', status === 403 ? 'not_member' : undefined));
		await after();
		expect(states(outbox)).toEqual(['a stuck?']);
	});
});

/** Two messages that could not get through: the server answers neither. */
async function stuckPair(t: ReturnType<typeof tab>) {
	t.outbox.send(draft('a'));
	t.outbox.send(draft('b'));
	await after(40_000);
	t.calls.length = 0;
}

describe('a message put back from one that may be saved', () => {
	it('stays so, though this time no try is made', async () => {
		const { outbox, page } = tab();
		page.isOnline = false;
		outbox.send({ ...draft('a'), maybeSaved: true });
		await after(40_000);
		expect(states(outbox)).toEqual(['a stuck?']);
	});
});

describe('within a visit', () => {
	it('the next Send sends what got stuck first, in order', async () => {
		const t = tab();
		await stuckPair(t);
		t.outbox.send(draft('c'));
		expect(states(t.outbox)).toEqual(['a waiting?', 'b waiting', 'c waiting']);
		expect(t.calls.map((c) => c.draft.id)).toEqual(['a']);
	});

	it('Send again on either sends both, in order', async () => {
		const t = tab();
		await stuckPair(t);
		t.outbox.sendAgain('b');
		expect(t.calls.map((c) => c.draft.id)).toEqual(['a']);
		expect(states(t.outbox)).toEqual(['a waiting?', 'b waiting']);
	});

	it('a message can be taken out once it has failed, not while on its way', async () => {
		const t = tab();
		t.outbox.send(draft('a'));
		expect(t.outbox.take('a')).toBeNull();
		await after(40_000);
		expect(t.outbox.take('a')).toMatchObject({ words: 'words of a', maybeSaved: true });
		expect(t.store.ids()).toEqual([]);
		expect(states(t.outbox)).toEqual([]);
	});

	it('the same words under the same id are one message', async () => {
		const t = tab();
		await stuckPair(t);
		t.outbox.send(draft('a'));
		expect(states(t.outbox)).toEqual(['a waiting?', 'b waiting']);
	});

	it('a message taken out and sent again waits for its old try to end', async () => {
		const t = tab();
		t.outbox.send(draft('a'));
		t.page.hide();
		vi.setSystemTime(Date.now() + VISIT_HIDDEN_MS + 1);
		t.page.show();
		t.outbox.take('a');
		t.outbox.send(draft('a'));
		expect(t.calls.filter((c) => c.out)).toHaveLength(1);
		// The old try ends unanswered (so the message may be saved), and the next follows the usual gap.
		await after(SEND_TRY_MS + 1_000);
		expect(t.calls).toHaveLength(2);
		expect(t.calls.filter((c) => c.out)).toHaveLength(1);
		expect(states(t.outbox)).toEqual(['a waiting?']);
	});

	it.each([
		['just under', VISIT_HIDDEN_MS - 60_000, ['a waiting?', 'b waiting', 'c waiting']],
		['just over', VISIT_HIDDEN_MS + 60_000, ['a stuck? old', 'b stuck old', 'c waiting?']],
	])('hidden for %s an hour', async (_name, away, expected) => {
		const t = tab();
		await stuckPair(t);
		t.page.hide();
		await after(away);
		t.page.show();
		t.outbox.send(draft('c'));
		expect(states(t.outbox)).toEqual(expected);
	});

	it('an hour away with a message on its way sends nothing, even if a timer wakes first', async () => {
		const t = tab();
		t.outbox.send(draft('a'));
		t.calls[0].fail(noAnswer());
		t.outbox.send(draft('b'));
		await after();
		t.page.hide();
		// A phone freezes the page: the clock moves, and the retry fires before any visibility event.
		vi.setSystemTime(Date.now() + VISIT_HIDDEN_MS + 1);
		await after(1_000);
		expect(t.calls).toHaveLength(1);
		expect(states(t.outbox)).toEqual(['a stuck? old', 'b stuck old']);
	});
});

describe('after a reload', () => {
	it('shows what was on its way as maybe sent, and sends nothing by itself', async () => {
		const store = new Store();
		const before = tab(store);
		before.outbox.send(draft('a'));
		before.outbox.send(draft('b'));
		await after(1_000);
		before.outbox.stop();

		const t = tab(store);
		await after(VISIT_HIDDEN_MS);
		expect(states(t.outbox)).toEqual(['a stuck? old', 'b stuck? old']);
		expect(t.calls).toHaveLength(0);

		t.outbox.send(draft('c'));
		expect(t.calls.map((c) => c.draft.id)).toEqual(['c']);
		t.calls[0].answer(posted('c'));
		await after();
		t.outbox.sendAgain('b');
		expect(t.calls.map((c) => c.draft.id)).toEqual(['c', 'b']);
		expect(states(t.outbox)).toEqual(['a stuck? old', 'b waiting?']);
	});

	it('keeps a refused one refused, and a list settles what it holds', async () => {
		const store = new Store();
		const before = tab(store);
		before.outbox.send(draft('a'));
		before.calls[0].fail(refusal(400, 'The scene has ended.'));
		before.outbox.send(draft('b'));
		await after(40_000);
		before.outbox.stop();

		const t = tab(store);
		expect(states(t.outbox)).toEqual(['a refused old', 'b stuck? old']);
		expect(t.outbox.messages[0].reason).toBe('The scene has ended.');
		t.outbox.seen([posted('b')]);
		expect(states(t.outbox)).toEqual(['a refused old']);
		expect(t.sent).toHaveLength(1);
		expect(store.ids()).toEqual(['a']);
	});

	it('drops a message 14 days after its tap, however lately it was rewritten', async () => {
		const day = 24 * 60 * 60 * 1000;
		const store = new Store();
		const before = tab(store);
		before.outbox.send(draft('a'));
		await after(40_000);
		vi.setSystemTime(Date.now() + 10 * day);
		before.outbox.sendAgain('a');
		await after(40_000);
		before.outbox.stop();
		vi.setSystemTime(Date.now() + UNSENT_MAX_AGE_MS - 10 * day);
		expect(states(tab(store).outbox)).toEqual([]);
		expect(store.ids()).toEqual([]);
	});

	it('loads them oldest first, whatever order storage lists them in', async () => {
		const store = new Store();
		const before = tab(store);
		before.outbox.send(draft('a'));
		await after(1_000);
		before.outbox.send(draft('b'));
		before.outbox.stop();
		const first = store.map.get('a')!;
		store.map.delete('a');
		store.map.set('a', first);
		expect(tab(store).outbox.messages.map((m) => m.id)).toEqual(['a', 'b']);
	});
});

it('sends a message however old when asked to', async () => {
	const { outbox, calls } = tab();
	outbox.send(draft('a'));
	await after(40_000);
	calls.length = 0;
	vi.setSystemTime(Date.now() + UNSENT_MAX_AGE_MS + 1);
	outbox.sendAgain('a');
	expect(calls.map((c) => c.draft.id)).toEqual(['a']);
});

describe('a stopped queue', () => {
	it('takes no new message, and says so, so the box keeps the words', () => {
		const t = tab();
		expect(t.outbox.send(draft('a'))).toBe(true);
		t.outbox.stop();
		expect(t.outbox.send(draft('b'))).toBe(false);
		expect(t.store.ids()).toEqual(['a']);
	});
});

describe('two tabs', () => {
	it('each keep a message of their own', async () => {
		const store = new Store();
		const one = tab(store);
		const two = tab(store);
		one.outbox.send(draft('a'));
		two.outbox.send(draft('b'));
		expect(store.ids()).toEqual(['a', 'b']);
		one.calls[0].answer(posted('a'));
		await after();
		expect(store.ids()).toEqual(['b']);
	});

	it('keeps a message while its try is out, though the other tab was told of it first', async () => {
		const store = new Store();
		const other = tab(store);
		const one = tab(store);
		one.outbox.send(draft('a'));
		other.outbox.seen([posted('a')]);
		expect(store.ids()).toEqual([]);
		one.page.on!.stored('a');
		expect(states(one.outbox)).toEqual(['a waiting?']);
		// Nor does anything written while the try is out bring the entry back.
		one.page.hide();
		vi.setSystemTime(Date.now() + VISIT_HIDDEN_MS + 1);
		one.page.show();
		expect(store.ids()).toEqual([]);
		expect(states(one.outbox)).toEqual(['a stuck? old']);
		one.calls[0].answer(posted('a'));
		await after();
		expect(one.sent).toHaveLength(1);
		expect(states(one.outbox)).toEqual([]);
	});

	it('hands on an answer for a message deleted here while its try was out', async () => {
		const { outbox, page, calls, sent } = tab();
		outbox.send(draft('a'));
		page.hide();
		vi.setSystemTime(Date.now() + VISIT_HIDDEN_MS + 1);
		page.show();
		expect(outbox.take('a')).not.toBeNull();
		calls[0].answer(posted('a'));
		await after();
		expect(sent).toHaveLength(1);
	});

	it("takes on the other's doubt, and its refusal's proof", async () => {
		const store = new Store();
		const one = tab(store);
		one.page.isOnline = false;
		one.outbox.send(draft('a'));
		await after(40_000);
		const two = tab(store);
		two.outbox.sendAgain('a');
		one.page.on!.stored('a');
		expect(states(one.outbox)).toEqual(['a stuck?']);
		two.calls[0].fail(refusal(400, 'The scene has ended.'));
		await after();
		one.page.on!.stored('a');
		expect(states(one.outbox)).toEqual(['a refused']);
		expect(one.outbox.messages[0].reason).toBe('The scene has ended.');
	});

	it("does not write its own certainty over another tab's doubt", async () => {
		const store = new Store();
		const one = tab(store);
		one.page.isOnline = false;
		one.outbox.send(draft('a'));
		await after(40_000);
		const two = tab(store);
		two.outbox.sendAgain('a');
		// Tab one was frozen: it never heard of that try, and wakes an hour later.
		one.page.hide();
		vi.setSystemTime(Date.now() + VISIT_HIDDEN_MS + 1);
		one.page.show();
		expect(JSON.parse(store.read('a')!).maybeSaved).toBe(true);
		expect(states(one.outbox)).toEqual(['a stuck? old']);
	});

	it.each([
		['', false, 'a refused'],
		[' after the visit ended', true, 'a stuck old'],
	])("drops another tab's doubt when its own try is refused%s", async (_, away, left) => {
		const store = new Store();
		const one = tab(store);
		one.page.isOnline = false;
		one.outbox.send(draft('a'));
		await after(40_000);
		one.page.isOnline = true;
		one.outbox.sendAgain('a');
		if (away) {
			one.page.hide();
			vi.setSystemTime(Date.now() + VISIT_HIDDEN_MS + 1);
			one.page.show();
		}
		// Another tab tries it meanwhile and gets no answer; this one doesn't hear of it. What that
		// tab leaves stored differs from this one's last write: stuck against waiting, either way round.
		const two = tab(store);
		two.outbox.sendAgain('a');
		two.calls[0].fail(noAnswer());
		await after();
		if (!away) {
			two.page.hide();
			vi.setSystemTime(Date.now() + VISIT_HIDDEN_MS + 1);
			two.page.show();
		}
		one.calls[0].fail(refusal(400, 'The scene has ended.'));
		await after();
		expect(states(one.outbox)).toEqual([left]);
		expect(JSON.parse(store.read('a')!).maybeSaved).toBe(false);
	});

	it('leaves a message on its way to its answer when a list shows its post deleted', async () => {
		const { outbox, calls } = tab();
		const answered: (string | undefined)[] = [];
		outbox.onSent((_, to) => answered.push(to?.words));
		outbox.send(draft('a'));
		const gone = posted('a', { deleted_at: '2026-12-27T12:00:00Z' });
		outbox.seen([gone]);
		expect(states(outbox)).toEqual(['a waiting?']);
		calls[0].answer(gone);
		await after();
		expect(answered).toEqual(['words of a']);
		expect(states(outbox)).toEqual([]);
	});

	// The chat's Edit on such a one asks first.
	it('can leave a refused message in doubt, when the other tab tries it after the refusal', async () => {
		const store = new Store();
		const one = tab(store);
		one.page.isOnline = false;
		one.outbox.send(draft('a'));
		await after(40_000);
		const two = tab(store);
		one.page.isOnline = true;
		one.outbox.sendAgain('a');
		one.calls[0].fail(refusal(400, 'The scene has ended.'));
		await after();
		two.outbox.sendAgain('a');
		one.page.on!.stored('a');
		expect(states(one.outbox)).toEqual(['a refused?']);
	});

	it('a tab drops what the other sends or deletes', async () => {
		const store = new Store();
		const one = tab(store);
		one.outbox.send(draft('a'));
		await after(40_000);
		const two = tab(store);
		one.outbox.take('a');
		two.page.on!.stored('a');
		expect(states(two.outbox)).toEqual([]);
	});

	it('a tab that missed the removal neither sends it nor writes it back', async () => {
		const store = new Store();
		const one = tab(store);
		one.outbox.send(draft('a'));
		await after(40_000);
		const two = tab(store);
		one.outbox.take('a');
		two.outbox.sendAgain('a');
		await after(40_000);
		expect(two.calls).toHaveLength(0);
		expect(store.ids()).toEqual([]);
		expect(states(two.outbox)).toEqual([]);
	});

	it('a message deleted elsewhere between two tries is not tried again', async () => {
		const store = new Store();
		const one = tab(store);
		one.outbox.send(draft('a'));
		one.calls[0].fail(noAnswer());
		await after();
		store.remove('a');
		await after(1_000);
		expect(one.calls).toHaveLength(1);
		expect(store.ids()).toEqual([]);
	});
});

it('keeps and sends a message storage would not take', async () => {
	const { outbox, store, calls } = tab();
	store.full = true;
	outbox.send(draft('a'));
	calls[0].fail(noAnswer());
	await after(1_000);
	expect(calls).toHaveLength(2);
	expect(states(outbox)).toEqual(['a waiting?']);
});

describe('when the account changes', () => {
	/** A browser for the real queue: storage, and a request that never answers. */
	function browser() {
		const map = new Map<string, string>();
		const localStorage = {
			get length() {
				return map.size;
			},
			key: (i: number) => [...map.keys()][i] ?? null,
			getItem: (k: string) => map.get(k) ?? null,
			setItem: (k: string, v: string) => void map.set(k, v),
			removeItem: (k: string) => void map.delete(k),
		};
		const signals: AbortSignal[] = [];
		const sends: RequestInit[] = [];
		vi.stubGlobal('window', { localStorage, addEventListener: () => {}, removeEventListener: () => {} });
		vi.stubGlobal('document', {
			visibilityState: 'visible',
			addEventListener: () => {},
			removeEventListener: () => {},
		});
		vi.stubGlobal('navigator', { onLine: true });
		vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
			if (url === '/api/sessions') return Promise.resolve(new Response(null, { status: 204 }));
			signals.push(init.signal!);
			sends.push(init);
			return new Promise(() => {});
		});
		return { map, signals, sends };
	}
	const seat = { gameID: 4, playerID: ME };

	it('the queue sends nothing more, and a new one starts from what is stored', async () => {
		const { signals } = browser();
		const outbox = chatOutboxFor(seat);
		outbox.send(draft('a'));
		outbox.send(draft('b'));

		accountChanged();
		await after(40_000);

		expect(signals.map((s) => s.aborted)).toEqual([true]);
		expect(states(outbox)).toEqual([]);
		const next = chatOutboxFor(seat);
		expect(next).not.toBe(outbox);
		expect(states(next)).toEqual(['a stuck? old', 'b stuck? old']);
		accountChanged();
	});

	it('the request says whose message it is, under its id', () => {
		const { sends } = browser();
		chatOutboxFor(seat).send(draft('a'));
		expect(JSON.parse(sends[0].body as string)).toEqual({ body: 'words of a', player_id: ME });
		expect(sends[0].headers).toMatchObject({ 'Idempotency-Key': 'a' });
		accountChanged();
	});

	it('takes a 200 without a post for no answer, and tries again', async () => {
		const { sends } = browser();
		vi.stubGlobal('fetch', (_: string, init: RequestInit) => {
			sends.push(init);
			return Promise.resolve(new Response('{}', { status: 200 }));
		});
		const outbox = chatOutboxFor(seat);
		outbox.send(draft('a'));
		await after(1_000);
		expect(sends).toHaveLength(2);
		expect(states(outbox)).toEqual(['a waiting?']);
		accountChanged();
	});

	it('signing out drops the unsent messages too', async () => {
		const { map } = browser();
		chatOutboxFor(seat).send(draft('a'));
		expect([...map.keys()]).toContain(`uneasy:text:4:${ME}:game:outbox:a`);
		await logout();
		expect([...map.keys()]).toEqual([]);
		expect(states(chatOutboxFor(seat))).toEqual([]);
		accountChanged();
	});
});
