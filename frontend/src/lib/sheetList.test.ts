// Which open sheets the roll's sheet waits for, and closes when it is asked for.
import { describe, expect, it, vi } from 'vitest';
import { closeListedSheets, listSheet, sheetOver } from './sheetList.svelte.js';

const column = (name: string) => ({ name }) as unknown as HTMLElement;
const play = column('play');
const record = column('record');

describe('the open sheets', () => {
	it('counts one over Play, or over the whole screen, and not one beside it', () => {
		const beside = listSheet({ host: () => record, close: () => {} });
		expect(sheetOver(play)).toBe(false);
		const over = listSheet({ host: () => play, close: () => {} });
		expect(sheetOver(play)).toBe(true);
		over();
		const phone = listSheet({ host: () => null, close: () => {} });
		expect(sheetOver(play)).toBe(true);
		phone();
		beside();
		expect(sheetOver(play)).toBe(false);
	});

	it('closes every one of them, though closing takes each off the list', () => {
		const closes = [vi.fn(), vi.fn()];
		const off: (() => void)[] = closes.map((close, i) =>
			listSheet({
				host: () => null,
				close: () => {
					close();
					off[i]();
				},
			}),
		);
		closeListedSheets();
		for (const close of closes) expect(close).toHaveBeenCalledOnce();
		expect(sheetOver(play)).toBe(false);
	});
});
