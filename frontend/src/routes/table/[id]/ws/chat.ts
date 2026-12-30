// The chat: its posts, their edits, and who is typing.

import { EventTypes } from '#lib/sync/ws.js';
import type { ChatPost } from '#lib/api/index.js';
import { appendLivePost, replacePost } from '#lib/chat/chatFeed.js';
import { rollLine } from '#lib/roll/rollLine.js';
import { chatOutboxSeen } from '#lib/chat/chatOutbox.js';
import type { Handlers } from './context.js';

export const chatHandlers = {
	[EventTypes.TypingUpdate](ctx, msg) {
		const { player_id, display_name, typing, speaking_as_asset_id } = msg.payload as {
			player_id: number;
			display_name: string;
			typing: boolean;
			speaking_as_asset_id?: number | null;
		};
		const t = ctx.typingTimeouts.get(player_id);
		if (t) clearTimeout(t);
		if (typing) {
			ctx.typingMap.set(player_id, {
				playerID: player_id,
				name: display_name,
				assetID: speaking_as_asset_id ?? null,
			});
			ctx.typingTimeouts.set(
				player_id,
				setTimeout(() => {
					ctx.typingMap.delete(player_id);
					ctx.typingWho = [...ctx.typingMap.values()];
				}, 4000),
			);
		} else {
			ctx.typingMap.delete(player_id);
			ctx.typingTimeouts.delete(player_id);
		}
		ctx.typingWho = [...ctx.typingMap.values()];
	},
	[EventTypes.ScenePostCreated](ctx, msg) {
		const post = msg.payload.post as ChatPost;
		const line = rollLine(post, ctx.plans);
		if (line) ctx.rollPosted(line.rollID, post.plan_id ?? null, post.id, line.rollerID);
		appendLivePost(ctx.chatFeed, post);
		// A history window takes no live post, and yours must still leave the queue.
		chatOutboxSeen(ctx.chatFeed.gameID, post);
	},
	[EventTypes.ScenePostEdited](ctx, msg) {
		// The same post, new words: replaced by id wherever the feed holds it.
		replacePost(ctx.chatFeed, msg.payload.post as ChatPost);
	},
} satisfies Handlers;
