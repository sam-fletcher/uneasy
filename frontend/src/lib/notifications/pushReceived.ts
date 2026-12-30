// pushReceived.ts — what the service worker does with a push, and with a tap on
// its notification. It lives here, not in the worker, so that it can be
// unit-tested; the worker passes itself in.

import { setBadge, type BadgeTarget } from './appBadge.js';
import crown from './notification-crown.png?inline';

/** handler/push_wording.go's pushPayload. */
export interface PushPayload {
	title: string;
	body: string;
	tag: string;
	url: string;
	/** Tables waiting on the player. Absent from the two pushes sent at once
	 *  (handler/push_at_once.go) and from an older server's, which all leave the
	 *  icon as it was. */
	badge?: number;
	/** A test notification's id, made by the page that asked for it. */
	test_id?: string;
}

/** The crown Chrome on Android draws in the status bar. Without one the phone showed
 *  a plain bell. Android keeps only the picture's transparency and colours the shape
 *  itself, so it is a white crown on nothing: icon-192.png, on its dark tile, would
 *  come out as a solid square. iPhones and Firefox ignore it.
 *
 *  Inlined into the worker (`?inline` makes it a data: URL) because the browser loads
 *  the picture before it shows the notification: from an address, every push would
 *  wait on a download (docs/decisions/notifications.md, "No new round trips"). */
export const STATUS_BAR_ICON = crown;

/** Posted to every open page once a test notification has been shown, so that the
 *  page that asked for it knows it reached this browser. */
export interface PushTestShown {
	type: 'push-test-shown';
	test_id: string;
}

/** The parts of a window client that a push or a tap needs. */
export interface PageClient {
	url: string;
	postMessage(message: PushTestShown): void;
	focus?(): Promise<unknown>;
}

/** The parts of ServiceWorkerGlobalScope a push and a tap need. */
export interface PushWorker {
	registration: {
		showNotification(title: string, options?: NotificationOptions): Promise<void>;
	};
	clients: {
		matchAll(options: { type: 'window'; includeUncontrolled: boolean }): Promise<readonly PageClient[]>;
		openWindow(url: string): Promise<unknown>;
	};
	location: { origin: string };
}

/** Every open page of the site, those this worker doesn't control yet included. */
function openPages(worker: PushWorker): Promise<readonly PageClient[]> {
	return worker.clients.matchAll({ type: 'window', includeUncontrolled: true });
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
		// The status bar's picture. Not payload.badge, which is the count on the
		// app's icon: the web platform calls both of them "badge".
		badge: STATUS_BAR_ICON,
		tag: payload.tag,
		// Repeat pings for the same table replace the old one instead of
		// stacking (settled decisions table, adr/NOTIFICATIONS_PLAN.md).
		renotify: true,
		data: { url: payload.url },
	};
	await worker.registration.showNotification(payload.title, options);

	// Only once it is shown: the page reads this as "the notification got here".
	// A page that isn't listening ignores it.
	if (typeof payload.test_id === 'string' && payload.test_id !== '') {
		const message: PushTestShown = { type: 'push-test-shown', test_id: payload.test_id };
		for (const page of await openPages(worker)) page.postMessage(message);
	}
}

/** A tap on a notification: focus a page already showing the path it links to,
 *  or open one. The path alone, since a page may have moved on to a hash
 *  (/profile#notifications) and is still the same page. */
export async function openFromNotification(url: string, worker: PushWorker): Promise<void> {
	const target = new URL(url, worker.location.origin);
	const existing = (await openPages(worker)).find((page) => new URL(page.url).pathname === target.pathname);
	if (existing?.focus) {
		await existing.focus();
		return;
	}
	await worker.clients.openWindow(target.href);
}
