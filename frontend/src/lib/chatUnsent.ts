// chatUnsent.ts — what the chat draws for your unsent messages (DECISIONS "Your own chat message,
// from the tap"). The queue itself is chatOutbox.ts; this turns its messages into what the feed
// can draw: their order, a stand-in post for each, and the lines under the ones that failed.
//
// A stand-in is never put in the feed's list (ADR-010), only in what is drawn: the list is what
// counts as read, as new and as your latest message.

import type { ChatPost } from '#lib/api/types.js';
import type { OutboxMessage } from '#lib/chatOutbox.js';

/** The order they are drawn in: the ones on their way first, then the failed ones, each in the order
 *  tapped. One on its way settles into the list, above everything unsent, so it must already be above
 *  the failed ones or it would jump as it settled. */
export function drawOrder(messages: readonly OutboxMessage[]): OutboxMessage[] {
	return [...messages.filter((m) => m.state === 'waiting'), ...messages.filter((m) => m.state !== 'waiting')];
}

const standInIDs = new Map<string, number>();

/** A post id for a message the server has not numbered: below zero, so never a real one, and the
 *  same for as long as the page lives, so the feed keeps the message's element. */
export function standInID(requestID: string): number {
	let id = standInIDs.get(requestID);
	if (id === undefined) {
		id = -(standInIDs.size + 1);
		standInIDs.set(requestID, id);
	}
	return id;
}

/** An unsent message as the post the feed would draw. It takes the time of the tap, but never one
 *  before the post above it: it has no place in the chronology yet, so it starts no day of its own
 *  under newer posts. */
export function standInPost(
	message: OutboxMessage,
	seat: { gameID: number; playerID: number; after: string | null },
): ChatPost {
	const tapped = new Date(message.at).toISOString();
	return {
		id: standInID(message.id),
		game_id: seat.gameID,
		row_number: null,
		plan_id: null,
		scene_id: null,
		author_id: seat.playerID,
		body: message.wire,
		created_at: seat.after != null && Date.parse(seat.after) > message.at ? seat.after : tapped,
		severity: 0,
		system_code: null,
		system_data: null,
		speaking_as_asset_id: message.speakingAsAssetID,
		voice: message.voice,
	};
}

/** The line under a failed message, and its button. */
export interface UnsentRow {
	text: string;
	button: 'send' | 'edit' | null;
	/** The message the button acts on. */
	messageID: string;
}

/** "Not sent." only when the server cannot have it (chatOutbox `maybeSaved`). `reason` is the
 *  server's words when its answer was what stopped them, so the line can't say there was none. */
function notSent(count: number, maybeSaved: boolean, reason = ''): string {
	const these = count > 1 ? 'these' : 'this';
	if (maybeSaved && reason) return `${count > 1 ? 'These' : 'This'} may not have been sent. ${reason}`;
	if (maybeSaved) return `No answer from the server, so ${these} may not have been sent.`;
	const said = count > 1 ? `${count} messages not sent.` : 'Not sent.';
	return reason ? `${said} ${reason}` : said;
}

/** The rows, by the id of the message each is drawn under. The ones stuck in this visit go again
 *  together, so they share one under the last of them; one from an earlier visit waits for its own
 *  tap, and a refused one has its own reason, so each of those has its own. `messages` in draw order. */
export function unsentRows(messages: readonly OutboxMessage[]): Map<string, UnsentRow> {
	const rows = new Map<string, UnsentRow>();
	const together = messages.filter((m) => m.state === 'stuck' && !m.earlier);
	for (const m of messages) {
		if (m.state === 'refused') {
			const text = notSent(1, m.maybeSaved, m.reason);
			rows.set(m.id, { text, button: m.editable ? 'edit' : null, messageID: m.id });
		} else if (m.state === 'stuck' && m.earlier) {
			rows.set(m.id, { text: notSent(1, m.maybeSaved), button: 'send', messageID: m.id });
		}
	}
	const last = together.at(-1);
	if (last) {
		const text = notSent(
			together.length,
			together.some((m) => m.maybeSaved),
			together.find((m) => m.reason)?.reason,
		);
		rows.set(last.id, { text, button: 'send', messageID: last.id });
	}
	return rows;
}
