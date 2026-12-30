import { describe, expect, it } from 'vitest';
import {
	cardMarks,
	chipDots,
	lineMarks,
	mergeLines,
	mergeRetinueSeen,
	newestID,
	newsForAsset,
	retinueSeenThrough,
	unseenNews,
	type AssetNewsItem,
} from './assetNews';

const item = (id: number, asset_id: number, kind: AssetNewsItem['kind'], ref: number | null = null): AssetNewsItem => ({
	id,
	asset_id,
	kind,
	marginalia_id: kind === 'note_added' || kind === 'note_torn' ? ref : null,
	secret_id: kind === 'secret_learned' ? ref : null,
});

describe('cardMarks', () => {
	it('is null for a card with nothing new', () => {
		expect(cardMarks([])).toBeNull();
	});
	it('puts a tear and a learned secret on the note count and the eye (SX4-00, the holding)', () => {
		expect(cardMarks([item(1, 7, 'note_torn', 70), item(2, 7, 'secret_learned', 9)])).toEqual({
			type: false,
			secrets: true,
			notes: true,
		});
	});
	it('puts an added note on the note count (SX4-00, the artifact)', () => {
		expect(cardMarks([item(1, 7, 'note_added', 71)])).toEqual({ type: false, secrets: false, notes: true });
	});
	it('puts an asset new to the retinue on its type glyph, and its notes carry none (SX4-00, the courier)', () => {
		expect(cardMarks([item(1, 7, 'arrived'), item(2, 7, 'note_torn', 70)])).toEqual({
			type: true,
			secrets: false,
			notes: false,
		});
	});
	it('still lights the eye of a new asset whose secret the viewer learned', () => {
		expect(cardMarks([item(1, 7, 'arrived'), item(2, 7, 'secret_learned', 9)])).toEqual({
			type: true,
			secrets: true,
			notes: false,
		});
	});
});

describe('lineMarks', () => {
	it('names each new note, torn note and learned secret (SX4-01)', () => {
		const lines = lineMarks([
			item(1, 7, 'note_torn', 70),
			item(2, 7, 'note_added', 71),
			item(3, 7, 'secret_learned', 9),
		]);
		expect([...lines.notes]).toEqual([70, 71]);
		expect([...lines.secrets]).toEqual([9]);
	});
	it('lights no note of an asset new to the retinue', () => {
		const lines = lineMarks([item(1, 7, 'arrived'), item(2, 7, 'note_added', 71), item(3, 7, 'secret_learned', 9)]);
		expect(lines.notes.size).toBe(0);
		expect([...lines.secrets]).toEqual([9]);
	});
	it('skips the break of a blank asset, which names no note', () => {
		expect(lineMarks([item(1, 7, 'note_torn', null)]).notes.size).toBe(0);
	});
	it('merges a change that lands while the card is open', () => {
		const a = lineMarks([item(1, 7, 'note_added', 71)]);
		const b = lineMarks([item(2, 7, 'note_torn', 70)]);
		expect([...mergeLines(a, b).notes].sort()).toEqual([70, 71]);
		expect(mergeLines(a, lineMarks([]))).toBe(a);
	});
});

describe('the card marker on this device', () => {
	const news = [item(1, 7, 'note_added', 71), item(2, 8, 'arrived'), item(3, 7, 'note_torn', 70)];
	it('hides what was seen here, and only on that card', () => {
		expect(unseenNews(news, new Map([[7, 3]])).map((n) => n.id)).toEqual([2]);
		expect(unseenNews(news, new Map([[7, 1]])).map((n) => n.id)).toEqual([2, 3]);
	});
	it('reads newest ids and one card', () => {
		expect(newestID(newsForAsset(news, 7))).toBe(3);
		expect(newestID([])).toBe(0);
	});
});

describe('chipDots', () => {
	const assets = [
		{ id: 7, owner_id: 20 },
		{ id: 8, owner_id: 30 },
	];
	it('lights the chip of the retinue that holds the changed asset now', () => {
		expect([...chipDots([item(5, 7, 'note_added', 71)], assets, {})]).toEqual([20]);
		// After alice (20) takes asset 8, its change lights her chip, not bob's (30).
		const taken = [
			{ id: 7, owner_id: 20 },
			{ id: 8, owner_id: 20 },
		];
		expect([...chipDots([item(6, 8, 'secret_learned', 9)], taken, {})]).toEqual([20]);
	});
	it('stays dark for changes the chip had when the retinue was last opened', () => {
		expect(chipDots([item(5, 7, 'note_added', 71)], assets, { 20: 5 }).size).toBe(0);
		expect([...chipDots([item(6, 7, 'note_added', 72)], assets, { 20: 5 })]).toEqual([20]);
	});
	it('ignores an asset the page does not hold', () => {
		expect(chipDots([item(5, 99, 'arrived')], assets, {}).size).toBe(0);
	});
});

describe('the chip marker', () => {
	const assets = [
		{ id: 7, owner_id: 20 },
		{ id: 8, owner_id: 30 },
	];
	const news = [item(4, 8, 'arrived'), item(5, 7, 'note_added', 71)];
	it('reports the newest change in that retinue only, and nothing at or under the marker', () => {
		expect(retinueSeenThrough(news, assets, 20, undefined)).toBe(5);
		expect(retinueSeenThrough(news, assets, 30, 0)).toBe(4);
		expect(retinueSeenThrough(news, assets, 20, 5)).toBeNull();
	});
	it('folds a reply in forwards only', () => {
		const cur = { 20: 5 };
		expect(mergeRetinueSeen(cur, { '20': 3 })).toBe(cur);
		expect(mergeRetinueSeen(cur, { '20': 6, '30': 2 })).toEqual({ 20: 6, 30: 2 });
	});
});
