// Component-side half of the Back-button overlay dismissal described in
// overlayHistory.ts. Call it once, at component init, from anything that
// covers the screen: RetinueSheet (so every sheet), the Prologue's claim modal
// and an asset peek.
//
//     dismissOnBack(() => open, onClose);
//
// `isOpen` is the single source of truth: every close path, whatever the
// button, must flip the state it reads. A close that goes around it leaves
// the history entry behind, and Back then does nothing visible.
//
// Only surfaces that cover content take an entry. An expandable in place (a
// disclosure, the secrets toggle, a Shake-Up spend) never does: Back would
// then undo one small UI state at a time and take many presses to leave the
// page.
//
// `enabled` turns the entry off while a surface isn't an overlay (no caller
// passes it today; chat and the Public Record are panes, not overlays).
// Crossing from enabled to disabled while open releases the entry.

import { pushState } from '$app/navigation';
import { page } from '$app/state';
import { untrack } from 'svelte';
import { createOverlayHistory, type OverlayHandle } from './overlayHistory';

// Shallow routing rather than raw history.pushState: SvelteKit's router keeps
// its own index in history.state and gets confused if entries appear behind
// its back, which would break real navigation, not just overlays.
const overlayHistory = createOverlayHistory({
	// The adapter's push is synchronous, and nothing waits on the router's promise.
	push: (depth) => {
		void pushState('', { overlayDepth: depth });
	},
	back: (count) => history.go(-count),
	href: () => location.href,
});

export function dismissOnBack(isOpen: () => boolean, close: () => void, enabled: () => boolean = () => true) {
	let handle: OverlayHandle | null = null;

	$effect(() => {
		const want = isOpen() && enabled();
		untrack(() => {
			if (want && handle === null) {
				handle = overlayHistory.acquire(close);
			} else if (!want && handle !== null) {
				overlayHistory.release(handle);
				handle = null;
			}
		});
	});

	// Mirror the router's view of the stack into the coordinator. Every caller
	// runs this, so with several overlay components mounted `observe` is called
	// once per mounted component per change — it's idempotent, and a watcher
	// per component is what lets the helper stand alone: HelpButton renders in
	// the global layout header, outside any table page that could host a single
	// shared watcher.
	$effect(() => {
		const depth = page.state.overlayDepth ?? 0;
		const href = page.url.href;
		untrack(() => overlayHistory.observe(depth, href));
	});

	// Unmounting with the overlay still open — the table shell tearing down
	// under a redirect — must not strand an owner the coordinator will keep
	// trying to reconcile.
	$effect(() => () => {
		if (handle !== null) {
			overlayHistory.release(handle);
			handle = null;
		}
	});
}
