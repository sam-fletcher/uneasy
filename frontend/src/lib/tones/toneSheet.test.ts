import { describe, expect, it, vi } from 'vitest';
import * as api from '#lib/api/index.js';
import { createToneSheet } from './toneSheet.svelte.js';

vi.mock('#lib/api/index.js', async (original) => ({
	...(await original<typeof api>()),
	listToneTopics: vi.fn(),
}));

describe('the Tones sheet', () => {
	it('takes this player’s view of a topic another player wrote', async () => {
		let topics = [
			{ id: 1, status: 'default' },
			{ id: 2, status: 'default' },
		] as never;
		const sheet = createToneSheet({
			gameID: () => '1',
			topics: () => topics,
			setTopics: (next) => (topics = next as never),
			noteWritten: vi.fn(),
		});
		vi.mocked(api.listToneTopics).mockResolvedValue({
			topics: [{ id: 1, status: 'never', floor_status: 'never' }],
		} as never);
		sheet.refresh(1);
		await vi.waitFor(() => expect(topics[0]).toMatchObject({ status: 'never' }));
		expect(topics[1]).toMatchObject({ status: 'default' });
	});
});
