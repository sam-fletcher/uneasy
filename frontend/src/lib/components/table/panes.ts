// panes.ts — the table's three panes, and what each one's tab or column name says.
//
// The table has three panes: Public Record, Play and Chat, left to right. Wide
// windows show them side by side as columns; narrow ones swap them with tabs. A
// pane's tab and its column name wear the same marks, so a mark means the same
// thing at any width:
//
//     Public Record   the blue "new" dot, whenever Laws or Rumors has something new
//     Play            the red badge, only while it is YOUR move
//     Chat            the blue "new" dot, while there are messages you haven't seen;
//                     the RED badge instead while one of them pings you (owner,
//                     2026-12-05: red as a badge means "something needs you")
//
// Both sit on the corner of the label (shared/CornerMark.svelte).

export type PaneId = 'record' | 'play' | 'chat';

/** The panes in the order they sit, left to right and along the tab bar. */
export const PANES: readonly PaneId[] = ['record', 'play', 'chat'];

/** What each pane is called: the game's own words for them. */
export const PANE_LABEL: Record<PaneId, string> = {
	record: 'Public Record',
	play: 'Play',
	chat: 'Chat',
};

/** Which panes are on screen right now. */
export type PaneShownState = Record<PaneId, boolean>;

/**
 * A pane's mark: none, the pane's usual one (true), or one of two that only Chat
 * ever has, each the red badge in the usual blue dot's place: `'mention'` while an
 * unread message pings you, `'unsent'` while a message of yours did not get through.
 */
export type PaneMark = boolean | 'mention' | 'unsent';

/** Which panes want a mark right now, and which. For `play` it means "your move". */
export type PaneMarkState = Record<PaneId, PaneMark>;

/** What the Public Record pane shows. Chosen with the chips at its foot. */
export type RecordTab = 'events' | 'laws' | 'rumors';

/** How many columns the layout draws (lib/table/tableLayout.svelte.ts). */
export type LayoutMode = 'phone' | 'two' | 'three';

/**
 * The left column's pane when Chat is docked. The tab the player chose can be
 * Chat only on a phone, where it means nothing in two columns, so it falls back
 * to Play.
 */
export function leftPaneOf(active: PaneId): 'record' | 'play' {
	return active === 'record' ? 'record' : 'play';
}

/**
 * Which panes are on screen. A phone shows the chosen one. Two columns show
 * Chat and whichever of Public Record and Play the left column is on. Three
 * show everything. A pane that isn't shown stays laid out but hidden, so it
 * keeps its scroll position and state.
 */
export function panesShown(mode: LayoutMode, active: PaneId): PaneShownState {
	if (mode === 'three') return { record: true, play: true, chat: true };
	if (mode === 'two') {
		const left = leftPaneOf(active);
		return { record: left === 'record', play: left === 'play', chat: true };
	}
	return { record: active === 'record', play: active === 'play', chat: active === 'chat' };
}

/**
 * The tab bar the layout calls for, and which tab is current: all three tabs on
 * a phone; the left column's two when Chat is docked (Chat needs no tab, it is
 * always there); none from three columns up, where every pane is a column.
 */
export function tabBarFor(mode: LayoutMode, active: PaneId): { panes: readonly PaneId[]; current: PaneId } {
	if (mode === 'phone') return { panes: PANES, current: active };
	if (mode === 'two') return { panes: ['record', 'play'], current: leftPaneOf(active) };
	return { panes: [], current: active };
}

/**
 * The marks to draw, one per pane. Public Record carries the "new" dot while
 * Laws or Rumors holds something new; Play carries the clock only when it is the
 * viewer's move; Chat carries the dot while there are messages the viewer hasn't
 * seen, or the red badge while one of them pings you. Each is a picture: no
 * counts reach the chrome.
 */
export function paneMarksFor(state: {
	lawsNew: boolean;
	rumorsNew: boolean;
	yourMove: boolean;
	unreadChat: boolean;
	/** An unread message pings you (lib/chat/chatFeed `hasUnreadMention`). */
	unreadMention?: boolean;
	/** A message of yours did not get through and waits for you. */
	unsent?: boolean;
}): PaneMarkState {
	return {
		record: state.lawsNew || state.rumorsNew,
		play: state.yourMove,
		// The red badge is for what needs you to act: your own unsent message first, then a
		// ping. A ping is always unread chat, but say so even if a caller forgets to: the
		// badge must never show without there being something behind it.
		chat: state.unsent ? 'unsent' : state.unreadMention ? 'mention' : state.unreadChat,
	};
}
