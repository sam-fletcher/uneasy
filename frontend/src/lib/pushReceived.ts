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
	clients: {
		matchAll(options: {
			type: 'window';
			includeUncontrolled: boolean;
		}): Promise<ReadonlyArray<{ url: string; focused?: boolean }>>;
	};
	registration: {
		showNotification(title: string, options?: NotificationOptions): Promise<void>;
	};
}

export async function receivePush(payload: PushPayload, worker: PushWorker, badge: BadgeTarget): Promise<void> {
	// The badge first: a push whose notification is suppressed below still
	// brings the count up to date.
	if (typeof payload.badge === 'number') await setBadge(payload.badge, badge);

	const windows = await worker.clients.matchAll({ type: 'window', includeUncontrolled: true });
	// Don't interrupt a player who already has this table open and focused in
	// front of them — they don't need a system notification to tell them what
	// they're already looking at.
	const alreadyFocused = windows.some((c) => new URL(c.url).pathname === payload.url && c.focused);
	if (alreadyFocused) return;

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
