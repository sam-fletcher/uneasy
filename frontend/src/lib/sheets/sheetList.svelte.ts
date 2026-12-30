// sheetList.svelte.ts — which sheets are open, over which column, and how to close each. The roll's
// sheet waits for one over Play, and closes them when it is asked for from the chat (DECISIONS "The
// roll's sheet"). RetinueSheet lists itself. An asset peek is not a sheet, and isn't here
// (lib/sheets/sheetEscape has the stack Escape reads, which counts peeks and isn't reactive).

import { untrack } from 'svelte';

export interface ListedSheet {
	/** The column the sheet covers, or null when it covers the whole screen. */
	host: () => HTMLElement | null;
	close: () => void;
}

let sheets = $state.raw<readonly ListedSheet[]>([]);

/** Lists a sheet while it is open; the returned function takes it off. Safe inside an effect. */
export function listSheet(sheet: ListedSheet): () => void {
	sheets = [...untrack(() => sheets), sheet];
	return () => {
		sheets = untrack(() => sheets).filter((s) => s !== sheet);
	};
}

/** Whether a sheet covers `column`, or the screen it is on. Reactive. */
export function sheetOver(column: HTMLElement | null): boolean {
	return sheets.some((s) => {
		const host = s.host();
		return host === null || host === column;
	});
}

export function closeListedSheets(): void {
	for (const sheet of untrack(() => sheets)) sheet.close();
}
