// tableLayout.svelte.ts — how many columns the table page is drawing right now.
//
// The table's three panes show as one, two or three columns depending on the
// viewport (lib/breakpoints.ts). Most of that is CSS, but the page also has to
// know which it is in: a phone gets a tab bar of three tabs, two columns get a
// tab bar of two, and three columns get none; a sheet covers the whole screen
// on a phone and one column above it. So the breakpoints are read once, here,
// and everything else reads `tableLayout.mode`.
//
// The two MediaQuery objects are made when the module loads, before the first
// render, so the first paint is already the right layout and nothing flips on
// mount (the app has no server rendering, so `window` is there). Reading
// `.current` inside a component or `$derived` subscribes to the viewport, and
// Svelte stops listening once nothing reads it, so nothing has to start or stop
// the watch.

import { MediaQuery } from 'svelte/reactivity';
import { threeColumnQuery, twoColumnQuery } from '#lib/breakpoints.js';
import type { LayoutMode } from '#lib/components/table/panes.js';

export type { LayoutMode };

const twoColumns = new MediaQuery(twoColumnQuery);
const threeColumns = new MediaQuery(threeColumnQuery);

/** Reactive. Read `tableLayout.mode`; there is nothing to assign. */
export const tableLayout = {
	get mode(): LayoutMode {
		if (threeColumns.current) return 'three';
		if (twoColumns.current) return 'two';
		return 'phone';
	},
};
