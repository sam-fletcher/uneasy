// api/push.ts — client for POST/DELETE /api/push-subscriptions
// (adr/NOTIFICATIONS_PLAN.md Session 4). Registers/removes the browser
// PushSubscription objects lib/push.ts creates via pushManager.subscribe.

import { apiFetch } from './client';

/** What both routes answer about the account, read after the write (handler/push_subscriptions.go).
 *  Every field is optional: an older server sends none of them, and the list and switch are left out
 *  if they could not be read. */
export interface DeviceAnswer {
	/** Whose answer it is: another tab may have signed in as someone else. */
	id?: number;
	notifications_on?: boolean;
	push_devices?: string[];
}

export function createPushSubscription(sub: PushSubscriptionJSON): Promise<DeviceAnswer> {
	return apiFetch('/push-subscriptions', {
		method: 'POST',
		body: JSON.stringify({
			endpoint: sub.endpoint,
			keys: { p256dh: sub.keys?.p256dh, auth: sub.keys?.auth },
		}),
	});
}

// An older server answers 204 with no body, which comes back null. apiFetch checks res.ok, so a
// failed unsubscribe throws.
export async function deletePushSubscription(endpoint: string): Promise<DeviceAnswer | null> {
	return apiFetch('/push-subscriptions', {
		method: 'DELETE',
		body: JSON.stringify({ endpoint }),
	});
}
