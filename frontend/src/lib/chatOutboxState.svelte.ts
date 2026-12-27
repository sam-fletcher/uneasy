// chatOutboxState.svelte.ts — a seat's queue of unsent messages (chatOutbox.ts) as Svelte state:
// the chat panel draws them and the table page marks the Chat tab. Both get the same queue, which
// outlives them. Nothing is made while a page renders on the server or in a render test: the queue
// reads storage and listens to the window.

import type { ChatPost } from '#lib/api/types.js';
import {
	chatOutboxFor,
	type ChatOutbox,
	type OutboxDraft,
	type OutboxMessage,
	type SentListener,
} from '#lib/chatOutbox.js';
import type { SavedTextOwner } from '#lib/savedText.svelte.js';

export interface ChatOutboxState {
	/** The unsent messages, oldest first. */
	readonly messages: OutboxMessage[];
	/** One has been on its way long enough to say so. */
	readonly slow: boolean;
	/** False if the message was not taken: keep it in the box. */
	send(draft: OutboxDraft): boolean;
	sendAgain(id: string): void;
	take(id: string): OutboxMessage | null;
	seen(posts: readonly ChatPost[]): void;
}

/** Call during component setup. `onSent` hears of each message as the server's copy takes over. */
export function useChatOutbox(owner: () => SavedTextOwner | null, onSent?: SentListener): ChatOutboxState {
	let outbox: ChatOutbox | null = null;
	let messages = $state.raw<OutboxMessage[]>([]);
	let slow = $state(false);

	// By its parts: the owner is a new object each time it is asked for.
	const seat = $derived.by(() => {
		const o = owner();
		return o ? `${o.gameID}:${o.playerID}` : null;
	});

	$effect(() => {
		if (seat == null) return;
		const [gameID, playerID] = seat.split(':').map(Number);
		const queue = chatOutboxFor({ gameID, playerID });
		outbox = queue;
		const read = () => {
			messages = queue.messages;
			slow = queue.slow;
		};
		read();
		const offChange = queue.onChange(read);
		const offSent = onSent ? queue.onSent(onSent) : null;
		return () => {
			offChange();
			offSent?.();
			outbox = null;
		};
	});

	return {
		get messages() {
			return messages;
		},
		get slow() {
			return slow;
		},
		send: (draft) => outbox?.send(draft) ?? false,
		sendAgain: (id) => outbox?.sendAgain(id),
		take: (id) => outbox?.take(id) ?? null,
		seen: (posts) => outbox?.seen(posts),
	};
}
