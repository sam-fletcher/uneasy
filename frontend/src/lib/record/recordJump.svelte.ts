// A tap on a plan or scene line in the Public Record, or on a round or act pip,
// which takes the chat to the post behind it. The post may not be loaded, so a
// jump can wait on the server: `waiting` names what was tapped for as long as it
// does, and the record draws "…" on it. A request can fail, and `error` then says
// so beside the record. A phone only switches to the Chat tab once there is
// somewhere to land (`arrive`), so a failed jump leaves the player where they
// tapped, and the chat keeps the window it had.
//
// The wait has an end. A request can be lost without ever failing, and a second
// tap on what is waiting is ignored, so after `GIVE_UP_AFTER_MS` the jump is
// given up: its request is cancelled, `error` says so, and a tap asks again.
//
// The state is here and not in the record's list, which is unmounted by a switch
// to Laws or Rumors: a jump goes on while its list is away.

import type { AnchorRequest, StageAnchorRequest } from '#lib/api/index.js';
import { ApiError, OFFLINE_MESSAGE } from '#lib/api/client.js';
import {
	chooseWindow,
	enterHistoryMode,
	loadedAnchor,
	resolveAnchor,
	type ChatFeedContext,
} from '#lib/chat/chatFeed.js';

/** The line or pip that was tapped. Two scene lines of one row ask for the same
 *  post, so it is the thing, not the request. */
export type Tapped = `round:${number}` | `act:${string}` | `plan:${number}` | `arrival:${number}` | `entry:${number}`;

/** Counted from the tap, so an older server's two requests share it. */
export const GIVE_UP_AFTER_MS = 10_000;

export class RecordJump {
	error = $state('');
	/** What was tapped, while its jump waits on the server; null otherwise. */
	waiting = $state<Tapped | null>(null);

	constructor(
		private readonly feed: ChatFeedContext,
		private readonly arrive: (postID: number) => void,
	) {}

	async to(req: AnchorRequest | StageAnchorRequest, tapped: Tapped): Promise<void> {
		// A second tap on what is already waiting: its request is out, so leave it.
		if (this.waiting === tapped) return;
		// Taken at the tap: a later jump, or "Return to now", and this one moves
		// nothing and reports nothing, however late it answers.
		const choice = chooseWindow(this.feed);
		this.error = '';
		// Only a request is worth a "…": a line whose post is loaded lands at once.
		this.waiting = loadedAnchor(this.feed, req) == null ? tapped : null;
		// Giving up is choosing the window afresh: like any other overtaking, it
		// cancels the request, and whatever that still answers moves nothing.
		const giveUp = setTimeout(() => {
			chooseWindow(this.feed);
			this.error = OFFLINE_MESSAGE;
		}, GIVE_UP_AFTER_MS);
		// Overtaken, the wait is over, whenever the request answers.
		choice.addEventListener('abort', () => {
			clearTimeout(giveUp);
			this.waiting = null;
		});
		try {
			const resolved = await resolveAnchor(this.feed, req, choice);
			if (!resolved || choice.aborted) return;
			if (!resolved.inWindow) await enterHistoryMode(this.feed, resolved.postID, choice, resolved.around);
			if (choice.aborted) return;
			this.arrive(resolved.postID);
		} catch (e) {
			if (!choice.aborted) this.error = e instanceof ApiError ? e.message : 'Could not open that in the chat.';
		} finally {
			clearTimeout(giveUp);
			// An overtaken jump's wait is the later one's by now.
			if (!choice.aborted) this.waiting = null;
		}
	}
}
