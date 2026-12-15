// assetReads.ts
// A read of the whole asset list, kept from putting an older list over newer events.
//
// The page replaces its assets wholesale from an HTTP read (the first load and every resync, and
// `refreshPlans` after a plan action), while the socket changes them one at a time
// (`asset.leveraged`, `asset.destroyed`, ...). The two are separate connections, so a read the
// server answered BEFORE an event can reach the page AFTER it. Applied as it stands, it puts the
// asset back as it was, and nothing says so again: the roll's list lost "carol · interfere · no dice
// left" this way, because her assets read as unleveraged once more (the roller's own cast runs
// `refreshPlans`, and carol's leverage calls follow at once). The recurring bug shape is "a slow fetch
// can land after the WebSocket patch and roll the panel back" (DECISIONS, Recurring bug shapes).
//
// The rule: an answer that an event overlapped is not applied. Every write the socket makes to the
// assets calls `touch()`; a read notes the count before it goes out, and if the count has moved when
// the answer lands, the answer may predate the event, so it reads again. The next read starts after the
// event, so the server answers it with the event already in. A read that no event overlapped is
// returned at once. Pure (no Svelte), so the page, the socket's context and the tests share one rule.

import type { Asset } from '#lib/api/index.js';

/** How many times a read goes out again when events keep landing while it is out. After that the newest
 *  answer is returned as it is: a socket that never stops talking must not hold the page's load. */
export const MAX_ASSET_READS = 4;

export interface AssetReads {
	/** The socket (or any writer that is not a read) changed the assets just now. */
	touch(): void;
	/** `read`, repeated until an answer arrives that no `touch` overlapped. A failed read rejects, as
	 *  `read` does, with nothing retried. */
	read(read: () => Promise<{ assets: Asset[] }>): Promise<{ assets: Asset[] }>;
}

export function createAssetReads(): AssetReads {
	let touches = 0;
	return {
		touch() {
			touches++;
		},
		async read(read) {
			for (let attempt = 1; ; attempt++) {
				const before = touches;
				const answer = await read();
				if (touches === before || attempt >= MAX_ASSET_READS) return answer;
			}
		},
	};
}
