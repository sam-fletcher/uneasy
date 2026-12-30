// api/push.ts — client for POST/DELETE /api/push-subscriptions
// (adr/NOTIFICATIONS_PLAN.md Session 4). Registers/removes the browser
// PushSubscription objects lib/notifications/push.ts creates via pushManager.subscribe.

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

/** A save that also carries "Try again": the device it replaces, deleted with it, and the id of the
 *  test to send the new one. */
export interface SwapSave {
	old_endpoint?: string;
	test_id: string;
}

export interface SaveAnswer extends DeviceAnswer {
	/** What became of the test, when the save asked for one. */
	test?: 'sending' | 'limited' | 'unavailable';
}

export function createPushSubscription(sub: PushSubscriptionJSON, swap?: SwapSave): Promise<SaveAnswer> {
	return apiFetch('/push-subscriptions', {
		method: 'POST',
		body: JSON.stringify({
			endpoint: sub.endpoint,
			keys: { p256dh: sub.keys?.p256dh, auth: sub.keys?.auth },
			...swap,
		}),
	});
}

/** What became of a test (handler/push_at_once.go). */
export type PushTestAnswer = 'sent' | 'gone' | 'unknown_device' | 'limited' | 'failed' | 'unavailable';

export function createPushTest(endpoint: string, testID: string): Promise<{ result: PushTestAnswer }> {
	return apiFetch('/push-subscriptions/test', {
		method: 'POST',
		body: JSON.stringify({ endpoint, test_id: testID }),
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
