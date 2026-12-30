import { afterEach, describe, expect, it, vi } from 'vitest';
import * as api from '#lib/api/index.js';
import { createChatFeed } from '#lib/chat/chatFeedState.svelte.js';
import { createSeenDots } from './seenDots.svelte.js';

vi.mock('#lib/api/index.js', async (original) => ({
	...(await original<typeof api>()),
	markRankingsSeen: vi.fn(() => Promise.resolve({ seen_update: 0 })),
	markTonesSeen: vi.fn(() => Promise.resolve({ seen_rev: 0 })),
	getSeenMarkers: vi.fn(),
}));
afterEach(() => vi.clearAllMocks());

function make() {
	let toneTopics = [{ id: 1, rev: 4 }] as never;
	// The unit suite compiles the module for the server, where its effects don't run: these are the methods.
	const dots = createSeenDots({
		gameID: () => '1',
		game: () => null,
		viewerID: () => 7,
		laws: () => [],
		treaties: () => [],
		rumors: () => [],
		truths: () => [],
		toneTopics: () => toneTopics,
		setToneTopics: (next) => (toneTopics = next as never),
		tonesOpen: () => false,
		recordShown: () => false,
		recordTab: () => 'events',
		chatShown: () => false,
		chatFeed: createChatFeed(() => '1'),
		hasUnreadChat: () => false,
	});
	return { dots };
}

describe('the table’s seen markers', () => {
	it('reports a ranking update once, and none before the marker is known', () => {
		const { dots } = make();
		dots.reportRankingsSeen(3);
		expect(api.markRankingsSeen).not.toHaveBeenCalled();
		dots.landMarkers({ laws: 0, rumors: 0, rankings: null });
		dots.reportRankingsSeen(3);
		dots.reportRankingsSeen(3);
		dots.reportRankingsSeen(2);
		expect(api.markRankingsSeen).toHaveBeenCalledTimes(1);
		expect(api.markRankingsSeen).toHaveBeenCalledWith('1', 3);
	});

	it('does not let an older load bring a podium or Tones dot back', () => {
		const { dots } = make();
		dots.landMarkers({ laws: 0, rumors: 0, rankings: 5, tones: 4 });
		dots.landMarkers({ laws: 0, rumors: 0, rankings: 2, tones: 1 });
		dots.reportRankingsSeen(5);
		expect(api.markRankingsSeen).not.toHaveBeenCalled();
		expect(dots.tonesNew).toBe(false);
	});

	it('lights no Tones dot for your own write', () => {
		const { dots } = make();
		dots.landMarkers({ laws: 0, rumors: 0, tones: 4 });
		dots.noteOwnToneWrite(1, 6);
		expect(dots.tonesNew).toBe(false);
		expect(api.markTonesSeen).toHaveBeenCalledWith('1', 6);
	});

	it('asks for the markers on the way back only when a read could clear a dot', async () => {
		const { dots } = make();
		dots.landMarkers({ laws: 0, rumors: 0, rankings: null, tones: 4 });
		await dots.rereadSeenMarkers();
		expect(api.getSeenMarkers).not.toHaveBeenCalled();
		// A second table: a marker only moves forward, so the first can't be put back behind the topic.
		const { dots: lit } = make();
		lit.landMarkers({ laws: 0, rumors: 0, rankings: null, tones: 1 });
		expect(lit.tonesNew).toBe(true);
		vi.mocked(api.getSeenMarkers).mockResolvedValue({ laws: 0, rumors: 0, chat: 0, tones: 4 } as never);
		await lit.rereadSeenMarkers();
		expect(api.getSeenMarkers).toHaveBeenCalledTimes(1);
		expect(lit.tonesNew).toBe(false);
	});
});
