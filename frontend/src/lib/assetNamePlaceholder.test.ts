import { describe, expect, it } from 'vitest';
import { assetNamePlaceholder } from './assetNamePlaceholder';

describe('assetNamePlaceholder', () => {
	it('says the type in words: the owner’s "Name your new resource asset…"', () => {
		expect(assetNamePlaceholder('resource')).toBe('Name your new resource asset…');
	});

	it('takes the type in any case, so a card step’s label works as it is', () => {
		expect(assetNamePlaceholder('Holding')).toBe('Name your new holding asset…');
	});

	it('says "the" for an asset that goes to someone else, never "your"', () => {
		expect(assetNamePlaceholder('artifact', true)).toBe('Name the new artifact asset…');
	});
});
