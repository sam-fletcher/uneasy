import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import MessageSheet from './MessageSheet.svelte';

/* What a message's sheet offers (server render: the confirm is a tap away, so the
   e2e spec covers it). */
const actions = (over: { canEdit: boolean; canDelete: boolean; why: string | null; error?: string }) =>
	render(MessageSheet, {
		props: {
			open: true,
			onClose: () => {},
			heading: 'Your message · 9:40',
			text: 'the words',
			deleting: false,
			error: '',
			onEdit: () => {},
			onCopy: () => {},
			onUnread: () => {},
			onDelete: () => {},
			...over,
		},
	})
		.body.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/<[^>]*>/g, '|')
		.split('|')
		.map((s) => s.trim())
		.filter(Boolean);

describe("a message's sheet", () => {
	it('lists Delete last, and says nothing about why', () => {
		const got = actions({ canEdit: true, canDelete: true, why: null });
		expect(got.slice(-4)).toEqual(['Edit', 'Copy text', 'Unread from here', 'Delete']);
	});

	it('says why in a line under the actions when Delete or Edit is missing', () => {
		const got = actions({ canEdit: true, canDelete: false, why: 'it is too late' });
		expect(got.slice(-4)).toEqual(['Edit', 'Copy text', 'Unread from here', 'it is too late']);
	});

	// A delete refused just before the row's own event arrives leaves both.
	it("lets the reason line stand in for a refused delete's error", () => {
		const refused = { canEdit: true, canDelete: false, why: 'it is too late', error: 'it is too late' };
		expect(actions(refused).filter((line) => line === 'it is too late')).toHaveLength(1);
		const failed = { canEdit: true, canDelete: true, why: null, error: 'no connection' };
		expect(actions(failed)).toContain('no connection');
	});
});
