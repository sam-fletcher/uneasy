// pushState.svelte.ts
// Whether this browser is on, read once and kept current, for the "Ping me when it's my move" row
// (lib/notifications/pingMe.ts). Called while a component initialises: the table page holds it for as long as the
// page is open, so the row can appear in the same frame as a copy instead of mounting and then
// waiting on `readPush()` (which awaits the service worker) at every hand-off.
//
// Re-read when the state can have changed behind our back: the permission event (Chrome, Firefox:
// browser settings, another tab, the Profile) and the page becoming visible or focused again
// (Safari, which rejects the permission query). It reads the browser, so each fire is free, unless
// there is a lost subscription to report (lib/notifications/pushDevices.ts); there is no timer.

import { fromStore } from 'svelte/store';
import { onPushPermissionChange, readPush, type PushState } from './push';
import { browserState, pushDevices, type PushReading } from './pushDevices';

/** `current` is null until it can be said (and stays null if the browser can't be read). */
export function trackPushState(): { readonly current: PushState | null } {
	let reading = $state<PushReading | null>(null);
	const account = fromStore(pushDevices);

	$effect(() => {
		function refresh() {
			void readPush()
				.then((r) => {
					reading = r;
				})
				.catch(() => {});
		}
		const onVisibility = () => {
			if (document.visibilityState === 'visible') refresh();
		};
		refresh();
		const unsubscribe = onPushPermissionChange(refresh);
		document.addEventListener('visibilitychange', onVisibility);
		window.addEventListener('focus', refresh);
		return () => {
			unsubscribe();
			document.removeEventListener('visibilitychange', onVisibility);
			window.removeEventListener('focus', refresh);
		};
	});

	return {
		get current() {
			return browserState(reading, account.current);
		},
	};
}
