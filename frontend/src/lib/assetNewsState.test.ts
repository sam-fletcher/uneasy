import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AssetNewsState, recordsAssetNews } from './assetNewsState.svelte';
import type { GamePhase } from '#lib/api/types.js';

// The asset-news read asks the server only once the game can hold news: the
// server records nothing before the Main Event (db/queries/asset_news.sql), so a
// read in the lobby or the Prologue is always empty (see assetNewsState.svelte.ts).

vi.mock('#lib/api/index.js', () => ({
	getAssetNews: vi.fn(async () => ({ news: [], retinues: {} })),
	markAssetSeen: vi.fn(async () => null),
	markRetinueSeen: vi.fn(async () => null),
}));

import { getAssetNews } from '#lib/api/index.js';

describe('recordsAssetNews', () => {
	it('is false before the Main Event and while the phase is unknown', () => {
		expect(recordsAssetNews(undefined)).toBe(false);
		expect(recordsAssetNews('lobby')).toBe(false);
		expect(recordsAssetNews('prologue')).toBe(false);
	});

	it('is true from the Main Event on', () => {
		expect(recordsAssetNews('main_event')).toBe(true);
		expect(recordsAssetNews('shake_up')).toBe(true);
		expect(recordsAssetNews('ended')).toBe(true);
	});
});

describe('AssetNewsState.refresh', () => {
	let phase: GamePhase | undefined;
	let state: AssetNewsState;

	beforeEach(() => {
		vi.mocked(getAssetNews).mockClear();
		phase = undefined;
		state = new AssetNewsState(
			() => 7,
			() => phase,
		);
	});

	it('does not read in the lobby or the Prologue', async () => {
		phase = 'lobby';
		await state.refresh();
		phase = 'prologue';
		await state.refresh();
		expect(getAssetNews).not.toHaveBeenCalled();
	});

	it('does not read before the game has loaded', async () => {
		await state.refresh();
		expect(getAssetNews).not.toHaveBeenCalled();
	});

	it('reads from the Main Event on, and again after the phase changes into it', async () => {
		phase = 'prologue';
		await state.refresh();
		expect(getAssetNews).not.toHaveBeenCalled();

		// The Prologue ends: the page loads the game in the Main Event and asks.
		phase = 'main_event';
		await state.refresh();
		expect(getAssetNews).toHaveBeenCalledTimes(1);
		expect(getAssetNews).toHaveBeenCalledWith(7);

		phase = 'shake_up';
		await state.refresh();
		expect(getAssetNews).toHaveBeenCalledTimes(2);
	});
});
