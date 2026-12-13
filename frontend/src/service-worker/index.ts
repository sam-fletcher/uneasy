/// <reference types="@sveltejs/kit" />
/// <reference no-default-lib="true" />
/// <reference lib="esnext" />
/// <reference lib="webworker" />

import { receivePush, type PushPayload } from '#lib/pushReceived.js';

// Push-only service worker (adr/NOTIFICATIONS_PLAN.md Session 4). No fetch
// handler and no asset caching on purpose — this app is a live multiplayer
// game; a stale-cache bug here would be worse than the offline support it'd
// buy. Its only job is to show a push notification (and set the app-icon badge
// from it) and route the click.

const sw = self as unknown as ServiceWorkerGlobalScope;

// Skip the default "waiting" lifecycle: there's nothing cached to go stale,
// so the new worker should take over immediately rather than waiting for
// every open tab to close.
sw.addEventListener('install', () => {
	// The usual form (MDN's example is the same): skipWaiting() only asks for the takeover,
	// and install has nothing left to do whether or not it has settled, so
	// event.waitUntil() would add nothing.
	void sw.skipWaiting();
});
sw.addEventListener('activate', (event) => {
	event.waitUntil(sw.clients.claim());
});

// The fields are lib/pushReceived.ts's PushPayload.
function parsePayload(event: PushEvent): PushPayload | null {
	if (!event.data) return null;
	try {
		return event.data.json() as PushPayload;
	} catch {
		return null;
	}
}

sw.addEventListener('push', (event) => {
	const payload = parsePayload(event);
	if (!payload) return;

	event.waitUntil(receivePush(payload, sw, sw.navigator));
});

sw.addEventListener('notificationclick', (event) => {
	event.notification.close();
	const url = (event.notification.data as { url?: string } | undefined)?.url;
	if (!url) return;

	event.waitUntil(
		(async () => {
			const clientsList = await sw.clients.matchAll({ type: 'window', includeUncontrolled: true });
			const target = new URL(url, sw.location.origin).href;
			const existing = clientsList.find((c) => c.url === target);
			if (existing) {
				await (existing as WindowClient).focus();
				return;
			}
			await sw.clients.openWindow(target);
		})(),
	);
});
