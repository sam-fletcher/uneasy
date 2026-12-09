// pushState.svelte.ts
// This device's push state, read once and kept current, for the "Ping me when it's my move" row
// (lib/pingMe.ts). Called while a component initialises: the table page holds it for as long as the
// page is open, so the row can appear in the same frame as a copy instead of mounting and then
// waiting on `getPushState()` (which awaits the service worker) at every hand-off.
//
// Re-read when the state can have changed behind our back: the permission event (Chrome, Firefox:
// browser settings, another tab, the Profile) and the page becoming visible or focused again
// (Safari, which rejects the permission query). It reads the browser, not the server, so each fire
// is free; there is no timer.

import { getPushState, onPushPermissionChange, type PushState } from './push';

/** `current` is null until the first read finishes (and stays null if the read fails). */
export function trackPushState(): { readonly current: PushState | null } {
	let state = $state<PushState | null>(null);

	$effect(() => {
		function refresh() {
			void getPushState()
				.then((s) => {
					state = s;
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
			return state;
		},
	};
}
