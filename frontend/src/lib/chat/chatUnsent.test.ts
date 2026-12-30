import { describe, expect, it } from 'vitest';
import type { OutboxMessage } from './chatOutbox.js';
import { drawOrder, standInID, standInPost, unsentRows } from './chatUnsent.js';

let at = 0;
function message(id: string, over: Partial<OutboxMessage> = {}): OutboxMessage {
	at += 1000;
	return {
		id,
		words: id,
		wire: id,
		picks: [],
		speakingAsAssetID: null,
		voice: null,
		at,
		state: 'stuck',
		maybeSaved: false,
		earlier: false,
		reason: '',
		editable: true,
		...over,
	};
}
const texts = (messages: OutboxMessage[]) => [...unsentRows(messages)].map(([under, row]) => [under, row.text]);

describe('the order unsent messages are drawn in', () => {
	it('puts the ones on their way above the failed, each as tapped', () => {
		const list = [message('a'), message('b', { state: 'waiting' }), message('c'), message('d', { state: 'waiting' })];
		expect(drawOrder(list).map((m) => m.id)).toEqual(['b', 'd', 'a', 'c']);
	});
});

describe('the rows under failed messages', () => {
	it('says one is not sent', () => {
		expect(texts([message('a')])).toEqual([['a', 'Not sent.']]);
	});

	it('shares one row under the last of those stuck in this visit', () => {
		expect(texts([message('a'), message('b'), message('c')])).toEqual([['c', '3 messages not sent.']]);
	});

	it('says of the whole group that it may not have been sent when any one may be saved', () => {
		expect(texts([message('a', { maybeSaved: true }), message('b')])).toEqual([
			['b', 'No answer from the server, so these may not have been sent.'],
		]);
		expect(texts([message('a', { maybeSaved: true })])).toEqual([
			['a', 'No answer from the server, so this may not have been sent.'],
		]);
	});

	it('says why when the login or the seat stopped them, and no more than "may" where one may be saved', () => {
		const reason = "You're signed in as someone else now.";
		expect(texts([message('a', { reason }), message('b')])).toEqual([['b', `2 messages not sent. ${reason}`]]);
		expect(texts([message('a', { reason, maybeSaved: true })])).toEqual([
			['a', `This may not have been sent. ${reason}`],
		]);
		expect(texts([message('a', { reason, maybeSaved: true }), message('b')])).toEqual([
			['b', `These may not have been sent. ${reason}`],
		]);
	});

	it('never says "Not sent." of a refused one that another try may yet save', () => {
		const rows = unsentRows([message('a', { state: 'refused', reason: 'The scene has ended.', maybeSaved: true })]);
		expect([...rows.values()]).toEqual([
			{ text: 'This may not have been sent. The scene has ended.', button: 'edit', messageID: 'a' },
		]);
	});

	it('gives each from an earlier visit, and each refused, a row of its own', () => {
		const rows = unsentRows([
			message('old', { earlier: true }),
			message('older', { earlier: true, maybeSaved: true }),
			message('no', { state: 'refused', reason: 'The scene has ended.' }),
			message('out', { state: 'refused', reason: 'Not a member.', editable: false }),
			message('sending', { state: 'waiting' }),
		]);
		expect([...rows.values()]).toEqual([
			{ text: 'Not sent.', button: 'send', messageID: 'old' },
			{ text: 'No answer from the server, so this may not have been sent.', button: 'send', messageID: 'older' },
			{ text: 'Not sent. The scene has ended.', button: 'edit', messageID: 'no' },
			{ text: 'Not sent. Not a member.', button: null, messageID: 'out' },
		]);
	});
});

describe('the stand-in post', () => {
	const seat = { gameID: 4, playerID: 7, after: null };

	it('is numbered below zero, the same every time it is drawn', () => {
		const id = standInID('x');
		expect(id).toBeLessThan(0);
		expect(standInID('x')).toBe(id);
		expect(standInID('y')).not.toBe(id);
	});

	it('takes the time of the tap, but never one before the post above it', () => {
		const m = message('t', { at: Date.parse('2026-05-02T10:00:00Z') });
		expect(standInPost(m, seat).created_at).toBe('2026-05-02T10:00:00.000Z');
		expect(standInPost(m, { ...seat, after: '2026-05-01T09:00:00Z' }).created_at).toBe('2026-05-02T10:00:00.000Z');
		expect(standInPost(m, { ...seat, after: '2026-05-03T09:00:00Z' }).created_at).toBe('2026-05-03T09:00:00Z');
	});
});
