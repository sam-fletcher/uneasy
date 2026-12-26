// pushReceived.ts — what the service worker does with a push. It lives here, not
// in the worker, so that it can be unit-tested; the worker passes itself in.

import { setBadge, type BadgeTarget } from './appBadge.js';

/** handler/push_wording.go's pushPayload. */
export interface PushPayload {
	title: string;
	body: string;
	tag: string;
	url: string;
	/** Tables waiting on the player. Absent from an older server's push, which
	 *  leaves the icon as it was. */
	badge?: number;
}

/** The parts of ServiceWorkerGlobalScope a push needs. */
export interface PushWorker {
	registration: {
		showNotification(title: string, options?: NotificationOptions): Promise<void>;
	};
}

export async function receivePush(payload: PushPayload, worker: PushWorker, badge: BadgeTarget): Promise<void> {
	// The badge first, so the count is right whatever the notification does.
	if (typeof payload.badge === 'number') await setBadge(payload.badge, badge);

	// Always show the notification, even when the page it opens is already
	// focused. Safari ends a site's subscriptions after three pushes that show
	// nothing, and a player who keeps a page in front would otherwise be cut off
	// with nothing to tell them why.
	//
	// `renotify` is supported by Chromium but missing from TypeScript's DOM
	// typings (6.0 dropped it), so the type adds it back.
	const options: NotificationOptions & { renotify?: boolean } = {
		body: payload.body,
		tag: payload.tag,
		// Repeat pings for the same table replace the old one instead of
		// stacking (settled decisions table, adr/NOTIFICATIONS_PLAN.md).
		renotify: true,
		data: { url: payload.url },
	};
	await worker.registration.showNotification(payload.title, options);
}
