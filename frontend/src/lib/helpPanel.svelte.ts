import type { SheetHost } from './sheetHost.js';

// A way for anything on a page to open the Help sheet that the header's "?"
// (HelpButton) owns. HelpButton keeps its own open state; this is only the
// doorbell. A counter rather than a boolean so a second ring still registers
// after the sheet was closed, and so nothing can be left stuck "open".
// Assumes one mounted HelpButton: two at once would both open. On /table/* only
// TableTitleBar's is mounted (the layout's header is hidden there).

/** The tabs of the Help sheet (HelpContent). */
export const HELP_TABS = ['goal', 'record', 'plans', 'rankings', 'dice', 'assets'] as const;
export type HelpTab = (typeof HELP_TABS)[number];

const isHelpTab = (v: unknown): v is HelpTab => (HELP_TABS as readonly unknown[]).includes(v);

export interface HelpRequest {
	/** The tab Help opens on. */
	tab: HelpTab;
	/** The column Help rises over, when it is not the page's usual one: a mark inside a
	 *  sheet that covers the whole screen (the claim sheet) asks for the screen, so Help
	 *  covers the sheet under it. Undefined: the page's usual column. */
	host?: SheetHost;
}

export const helpPanel = $state<{ requests: number; request: HelpRequest }>({
	requests: 0,
	request: { tab: 'goal' },
});

/** Ring for Help, on `tab` (Goal by default, as the title bar's "?" opens it). Anything that is not
 *  a tab opens on Goal: `openHelp` is passed bare as a click handler (the lobby's "Skim the basic
 *  rules" row did, until the tab argument arrived), where it is called with the event, and a Help with
 *  no tab selected is an empty sheet. The lobby now wraps it too; this is the belt. */
export function openHelp(tab: HelpTab = 'goal', host?: SheetHost): void {
	helpPanel.request = { tab: isHelpTab(tab) ? tab : 'goal', host: typeof host === 'function' ? host : undefined };
	helpPanel.requests += 1;
}

/** What HelpButton does with the doorbell's count. `seen` is the count it last acted on.
 *  Pure so the "two rings" cases can be pinned without a component: a count that moved
 *  opens Help once, whatever `open` was (a second ring while Help is up changes nothing,
 *  so it can never be a second Help or a second history entry), and a count that has not
 *  moved leaves everything alone. */
export function answerHelpRing(
	state: { open: boolean; seen: number },
	requests: number,
): { seen: number; opened: boolean } {
	if (requests === state.seen) return { seen: state.seen, opened: false };
	return { seen: requests, opened: !state.open };
}
