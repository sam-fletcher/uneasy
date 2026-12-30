// chatUnsentState.svelte.ts — your messages that the list doesn't have yet, as the chat panel draws
// them: the queue, their stand-ins in the feed, the rows under them, their sheet, and what a row and
// the sheet do. There is one for the panel, made in its setup. The queue itself is lib/chat/chatOutbox's,
// and what a stand-in and a row say is lib/chat/chatUnsent's.

import { untrack } from 'svelte';
import type { Asset, ChatPost, Player } from '#lib/api/index.js';
import type { ChatBox } from './chatBoxState.svelte.js';
import { holdOwnPost, postsToDraw, type ChatFeedContext } from './chatFeed.js';
import { useChatOutbox } from './chatOutboxState.svelte.js';
import { shownText } from './chatText.js';
import { drawOrder, standInPost, unsentRows } from './chatUnsent.js';

interface Sources {
	gameID: () => string | number;
	currentPlayerID: () => number | null;
	players: () => Player[];
	assets: () => Asset[];
	feed: () => ChatFeedContext;
	/** The list. */
	posts: () => ChatPost[];
	/** Where an unsent message's words go back to. */
	box: ChatBox;
	/** A span you folded opens for your own send (lib/chat/chatFoldState). */
	showSent: (requestID: string) => void;
	/** Takes the feed to what was just sent. */
	goToSent: () => void;
	focusBox: () => void;
	/** The chat's error line. */
	onError: (message: string) => void;
}

/** Call during component setup. */
export function useChatUnsent(sources: Sources) {
	const { box, showSent, goToSent, focusBox, onError } = sources;
	// The panel's values, by their own names.
	const gameID = $derived(sources.gameID());
	const currentPlayerID = $derived(sources.currentPlayerID());
	const players = $derived(sources.players());
	const assets = $derived(sources.assets());
	const feed = $derived(sources.feed());
	const posts = $derived(sources.posts());

	// The queue holds them (lib/chat/chatOutbox); here they are drawn, at the foot of the feed, as
	// stand-ins that are never in the list (lib/chat/chatUnsent). The server's copy takes over from the
	// answer or the live message, whichever comes first, and is held beside the list until the list
	// has it (`holdOwnPost`).
	const outbox = useChatOutbox(
		() => (currentPlayerID == null ? null : { gameID: Number(gameID), playerID: currentPlayerID }),
		(post, answered) => {
			holdOwnPost(feed, post);
			if (answered && post.deleted_at) box.wordsBack(answered);
		},
	);
	// A list, or a live message the list took, settles each message whose request id it carries.
	$effect(() => {
		const have = [...posts, ...feed.ownPosts];
		untrack(() => outbox.seen(have));
	});
	// Never both the message and its post: a post can be drawn before the queue has been told.
	const unsent = $derived.by(() => {
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- built inside a $derived, never mutated after it is read
		const have = new Set([...posts, ...feed.ownPosts].map((p) => p.request_id));
		return drawOrder(outbox.messages.filter((m) => !have.has(m.id)));
	});
	const standIns = $derived.by(() => {
		if (currentPlayerID == null) return [];
		const after = postsToDraw(feed).at(-1)?.created_at ?? null;
		return unsent.map((m) => standInPost(m, { gameID: Number(gameID), playerID: currentPlayerID, after }));
	});
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- built inside a $derived, never mutated after it is read
	const unsentByStandIn = $derived(new Map(standIns.map((p, i) => [p.id, unsent[i]])));
	const rows = $derived(unsentRows(unsent));
	// A row ends its speaker's run: the message under it says who again.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- built inside a $derived, never mutated after it is read
	const afterRow = $derived(new Set(unsent.slice(1).flatMap((m, i) => (rows.has(unsent[i].id) ? [m.id] : []))));
	// What a new row or a settled message changes, for the feed to follow.
	const unsentShape = $derived(unsent.map((m) => `${m.id}:${m.state}`).join());

	// ── A message that did not get through ────────────────────────────────────
	function sendAgain(id: string) {
		closeUnsentSheet();
		outbox.sendAgain(id);
		for (const m of outbox.messages) if (m.state === 'waiting') showSent(m.id);
		goToSent();
	}

	/** Back into the box (lib/chat/chatBoxState's `putBack`). */
	function putBack(id: string) {
		closeUnsentSheet();
		const message = outbox.take(id);
		if (!message) return;
		box.putBack(message);
		if (window.matchMedia('(pointer: fine)').matches) focusBox();
	}

	let unsentSheetID = $state<string | null>(null);
	let askPutBack = $state(false);
	const unsentSheetMessage = $derived(unsent.find((m) => m.id === unsentSheetID && m.state !== 'waiting') ?? null);
	// It went, or is on its way again, while the sheet was open.
	$effect(() => {
		if (unsentSheetID != null && unsentSheetMessage == null) closeUnsentSheet();
	});
	const unsentSheetText = $derived.by(() => {
		if (!unsentSheetMessage || currentPlayerID == null) return '';
		return shownText(
			standInPost(unsentSheetMessage, { gameID: Number(gameID), playerID: currentPlayerID, after: null }),
			players,
			assets,
		);
	});

	function openUnsentSheet(id: string) {
		askPutBack = false;
		unsentSheetID = id;
	}
	function closeUnsentSheet() {
		unsentSheetID = null;
		askPutBack = false;
	}
	/** The row's Edit: asks first if the server may have it, as the sheet's Put back does. */
	function editUnsent(id: string) {
		if (!unsent.find((m) => m.id === id)?.maybeSaved) return putBack(id);
		askPutBack = true;
		unsentSheetID = id;
	}
	async function copyUnsent() {
		const text = unsentSheetText;
		closeUnsentSheet();
		try {
			await navigator.clipboard.writeText(text);
		} catch {
			onError('Could not copy the text.');
		}
	}
	function deleteUnsent() {
		const id = unsentSheetID;
		closeUnsentSheet();
		if (id != null) outbox.take(id);
	}

	return {
		/** The queue, which the box sends into. */
		outbox,
		/** Those the list doesn't have, in the order drawn. */
		get messages() {
			return unsent;
		},
		get standIns() {
			return standIns;
		},
		/** The unsent message a stand-in post stands for. */
		get byStandIn() {
			return unsentByStandIn;
		},
		get rows() {
			return rows;
		},
		get afterRow() {
			return afterRow;
		},
		get shape() {
			return unsentShape;
		},
		sendAgain,
		putBack,
		edit: editUnsent,
		openSheet: openUnsentSheet,
		closeSheet: closeUnsentSheet,
		get sheetID() {
			return unsentSheetID;
		},
		get sheetMessage() {
			return unsentSheetMessage;
		},
		get sheetText() {
			return unsentSheetText;
		},
		get askPutBack() {
			return askPutBack;
		},
		copy: copyUnsent,
		delete: deleteUnsent,
	};
}
