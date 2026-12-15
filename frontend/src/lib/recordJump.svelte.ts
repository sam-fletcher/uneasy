// A tap on a plan or scene line in the Public Record, which takes the chat to
// the post behind it. The post may not be loaded, so a jump can make two
// requests; either can fail, and `error` then says so beside the record. A
// phone only switches to the Chat tab once there is somewhere to land
// (`arrive`), so a failed jump leaves the player where they tapped, and the
// chat keeps the window it had.

import type { AnchorRequest } from '#lib/api/index.js';
import { ApiError } from '#lib/api/client.js';
import { enterHistoryMode, resolveAnchor, type ChatFeedContext } from '#lib/chatFeed.js';

export class RecordJump {
	error = $state('');
	// Which tap is the newest: the player meant to go where they last tapped, so
	// an earlier jump that answers late moves nothing and reports nothing.
	private taps = 0;

	constructor(
		private readonly feed: ChatFeedContext,
		private readonly arrive: (postID: number) => void,
	) {}

	async to(req: AnchorRequest): Promise<void> {
		const tap = ++this.taps;
		const superseded = () => tap !== this.taps;
		this.error = '';
		try {
			const resolved = await resolveAnchor(this.feed, req);
			if (!resolved || superseded()) return;
			if (!resolved.inWindow) await enterHistoryMode(this.feed, resolved.postID, superseded);
			if (superseded()) return;
			this.arrive(resolved.postID);
		} catch (e) {
			if (!superseded()) this.error = e instanceof ApiError ? e.message : 'Could not open that in the chat.';
		}
	}
}
