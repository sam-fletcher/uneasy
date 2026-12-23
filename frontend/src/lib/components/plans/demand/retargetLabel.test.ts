import { describe, expect, it } from 'vitest';
import { retargetAssetLabel } from './retargetLabel';

describe('the re-aim form asset label', () => {
	it('says an exchange needs its peer, which the server requires', () => {
		expect(retargetAssetLabel('exchange_courtiers')).toBe('Target peer (required)');
	});
	it('says a rumor needs its subject, any asset, which the server requires', () => {
		expect(retargetAssetLabel('spread_rumors')).toBe('Target asset (required)');
	});
});
