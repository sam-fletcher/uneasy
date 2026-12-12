// tableMotion.ts — the table page's one watch gate, handed to the pieces that move (the chips'
// clock, the step heading, the title bar) through context. Outside a table page (the style guide,
// a unit test) there is none, and those pieces draw still.

import { getContext, setContext } from 'svelte';
import { apiBusy, apiIdle } from '#lib/api/client.js';
import { createWatchGate, type WatchGate } from './watchGate.js';

const KEY = Symbol('table-motion');

/** The table page's gate: closed until its first load has settled. Listens for the tab going away
 *  and coming back; `destroy` stops listening. */
export function createTableMotion(): { gate: WatchGate; destroy: () => void } {
	const inBrowser = typeof document !== 'undefined';
	const gate = createWatchGate({
		busy: apiBusy,
		idle: apiIdle,
		visible: () => inBrowser && document.visibilityState === 'visible',
		now: () => performance.now(),
		wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
	});
	if (!inBrowser) return { gate, destroy: () => {} };
	const onVisibility = () => {
		if (document.visibilityState === 'visible') gate.shown();
		else gate.hidden();
	};
	document.addEventListener('visibilitychange', onVisibility);
	return { gate, destroy: () => document.removeEventListener('visibilitychange', onVisibility) };
}

export function provideTableMotion(gate: WatchGate): void {
	setContext(KEY, gate);
}

export function useTableMotion(): WatchGate | null {
	return getContext<WatchGate | undefined>(KEY) ?? null;
}
