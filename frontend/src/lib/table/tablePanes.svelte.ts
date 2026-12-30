// tablePanes.svelte.ts — which pane of the table page is on screen, which of the Public Record's
// tabs, and the three columns' elements (lib/components/table/panes has the pure rules).

import { tick } from 'svelte';
import { leftPaneOf, panesShown, tabBarFor, type PaneId, type RecordTab } from '#lib/components/table/panes.js';
import { tableLayout } from './tableLayout.svelte.js';

export function createTablePanes() {
	// The table's three panes show as one, two or three columns, by viewport
	// width (lib/table/tableLayout). Below two columns a pane is a tab and `activePane`
	// is the one on screen. At two, Chat is docked and the left column shows
	// Public Record or Play. At three they all show. The table opens on Play, the
	// pane people return for, and the pane you pick is remembered only for this
	// visit: none of it is persisted and none of it is history, so Back leaves the
	// table instead of stepping through tabs.
	let activePane = $state<PaneId>('play');
	// What the Public Record pane shows. Opening Laws or Rumors is what marks
	// that list as seen.
	let recordTab = $state<RecordTab>('events');

	const layoutMode = $derived(tableLayout.mode);
	// Which panes are on screen, and the tab bar that goes with it. Both are
	// pure functions of the layout and the chosen pane (lib/components/table/panes).
	const leftPane = $derived(leftPaneOf(activePane));
	const paneShown = $derived(panesShown(layoutMode, activePane));
	const tabBar = $derived(tabBarFor(layoutMode, activePane));
	const tabPanes = $derived(tabBar.panes);
	const tabCurrent = $derived(tabBar.current);
	// From three columns up each column starts with its name, since no tab names
	// it. At two, only Chat's header does; on a phone the tab bar names them all.
	const nameColumns = $derived(layoutMode === 'three');

	async function selectPane(pane: PaneId) {
		activePane = pane;
		// The tab bar is drawn in the foot of whichever pane is showing, so the
		// button that was pressed is gone once the pane changes. Put focus on the
		// same tab in the new bar, or a keyboard or screen-reader user is dropped
		// back to the top of the page on every switch.
		await tick();
		document.querySelector<HTMLElement>(`.panes nav[aria-label="Panes"] [data-pane="${pane}"]`)?.focus();
	}
	function showRecordTab(tab: RecordTab) {
		activePane = 'record';
		recordTab = tab;
	}

	// The columns, for sheets to cover. Header sheets (Help, a player's retinue) cover Play, or
	// the left column when there are two; on a phone there is one column, so the answer is "the
	// screen".
	let recordColumn = $state<HTMLElement | null>(null);
	let playColumn = $state<HTMLElement | null>(null);
	let chatColumn = $state<HTMLElement | null>(null);

	return {
		get mode() {
			return layoutMode;
		},
		get shown() {
			return paneShown;
		},
		get tabs() {
			return tabPanes;
		},
		get currentTab() {
			return tabCurrent;
		},
		get nameColumns() {
			return nameColumns;
		},
		get recordTab() {
			return recordTab;
		},
		set recordTab(v) {
			recordTab = v;
		},
		get recordColumn() {
			return recordColumn;
		},
		set recordColumn(v) {
			recordColumn = v;
		},
		get playColumn() {
			return playColumn;
		},
		set playColumn(v) {
			playColumn = v;
		},
		get chatColumn() {
			return chatColumn;
		},
		set chatColumn(v) {
			chatColumn = v;
		},
		/** The column a header sheet covers; null is the screen. */
		get sheetHost() {
			if (layoutMode === 'three') return playColumn;
			if (layoutMode === 'two') return leftPane === 'record' ? recordColumn : playColumn;
			return null;
		},
		/** Puts a pane on screen, leaving focus alone. */
		show(pane: PaneId) {
			activePane = pane;
		},
		select: selectPane,
		showRecordTab,
	};
}
