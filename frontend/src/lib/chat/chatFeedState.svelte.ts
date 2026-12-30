// chatFeedState.svelte.ts — the table page's chat feed: the state behind the ChatFeedContext
// (see ./chatFeed) that ChatPanel, the socket's handlers and the page all share. Its fields are
// get/set accessors over these runes, the same pattern the table page's live handlers use for WSContext. Pass the
// object itself down rather than threading each field as a separate prop.

import type { ChatPost } from '#lib/api/index.js';
import type { ChatFeedContext } from './chatFeed.js';

export function createChatFeed(gameID: () => string): ChatFeedContext {
	let posts = $state<ChatPost[]>([]);
	let mode = $state<'live' | 'history'>('live');
	let hasMoreBefore = $state(false);
	let hasMoreAfter = $state(false);
	let lastReadPostID = $state(0);
	let initialReadMarker = $state(0);
	// The server's clock at the last fetch of the window from "now" (see
	// ChatFeedContext.syncedAt). Plain `let`: nothing renders from it.
	let syncedAt: string | null = null;
	// The newest post a chat list has answered with (lib/chat/chatFeed, ChatFeedContext.syncedTo).
	let syncedTo: number | null = null;
	let loadingOlder = $state(false);
	// The poster's own posts, drawn beside the list until it holds them (lib/chat/chatFeed `holdOwnPost`).
	let ownPosts = $state.raw<ChatPost[]>([]);
	return {
		get gameID() {
			return gameID();
		},
		get posts() {
			return posts;
		},
		set posts(v) {
			posts = v;
		},
		get mode() {
			return mode;
		},
		set mode(v) {
			mode = v;
		},
		get hasMoreBefore() {
			return hasMoreBefore;
		},
		set hasMoreBefore(v) {
			hasMoreBefore = v;
		},
		get hasMoreAfter() {
			return hasMoreAfter;
		},
		set hasMoreAfter(v) {
			hasMoreAfter = v;
		},
		get lastReadPostID() {
			return lastReadPostID;
		},
		set lastReadPostID(v) {
			lastReadPostID = v;
		},
		get initialReadMarker() {
			return initialReadMarker;
		},
		set initialReadMarker(v) {
			initialReadMarker = v;
		},
		get syncedAt() {
			return syncedAt;
		},
		set syncedAt(v) {
			syncedAt = v;
		},
		get syncedTo() {
			return syncedTo;
		},
		set syncedTo(v) {
			syncedTo = v;
		},
		get loadingOlder() {
			return loadingOlder;
		},
		set loadingOlder(v) {
			loadingOlder = v;
		},
		get ownPosts() {
			return ownPosts;
		},
		set ownPosts(v) {
			ownPosts = v;
		},
	};
}
