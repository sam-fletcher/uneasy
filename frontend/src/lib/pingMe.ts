// pingMe.ts
// The "Ping me when it's my move ›" row above a watcher's copy (decisions: "Screen anatomy" >
// "Several players acting", the 2026-12-08 "Watching and handing off" block, `WH1-44`). Two facts
// decide it, and each is read in one place:
//
//   1. the viewer sees a copy right now  -> `copyOnScreen`, read off the fade's own switch
//   2. this device won't get a push      -> `pingRowVisible`, from lib/push.ts's state
//
// Nothing here fires the browser's permission prompt: the row only links to the Profile.

import type { PushState } from './push';

/** The one attribute that fades a copy (app.css, [data-watching]); `true` is a copy. */
const COPY = '[data-watching="true"]';

/**
 * Shows the row for this viewer, on this device.
 *
 * Off and blocked are the two a player can fix from the Profile. `ios-needs-install` (iPhone
 * Safari, not yet on the Home Screen) shows it too: the decision's reason for hiding the row
 * "where the browser can't do push at all" is that the Profile has nothing to offer there, and
 * for this state the Profile does (the steps to install the app). Only `unsupported` is hidden,
 * with `on`. `null` is "not read yet": no row rather than a flash of one.
 */
export function pingRowVisible(input: { copyShown: boolean; pushState: PushState | null }): boolean {
	if (!input.copyShown) return false;
	return input.pushState === 'off' || input.pushState === 'denied' || input.pushState === 'ios-needs-install';
}

/** True when a watcher's copy is drawn anywhere under `root`. */
export function copyOnScreen(root: ParentNode): boolean {
	return root.querySelector(COPY) !== null;
}

/**
 * Reports whether the viewer is looking at a copy, for the play column it is put on.
 *
 * Why read the attribute, not have each view publish a flag: a copy is drawn in a dozen places
 * (the Prologue's three steps, the Shake-Up's frame, the main event's roll, scene, takeovers,
 * plan cards and preparation), and the fade is the one thing every one of them must switch
 * on `data-watching` to get. So "the fade is on screen" is the one signal that is true in every
 * phase, by construction: a copy added later has the row with no wiring, and the row can never
 * disagree with what is faded. The cases a done player keeps their own screen in (the Prologue's
 * undo window, a Shake-Up pick already made) draw `false` there, so they never count.
 *
 * It watches only the attribute and the tree's shape, and sets one boolean when it changes.
 */
export function copyPresence(node: HTMLElement, onChange: (shown: boolean) => void) {
	let last: boolean | null = null;
	const read = () => {
		const now = copyOnScreen(node);
		if (now === last) return;
		last = now;
		onChange(now);
	};
	read();
	const observer = new MutationObserver(read);
	observer.observe(node, {
		subtree: true,
		childList: true,
		attributes: true,
		attributeFilter: ['data-watching'],
	});
	return {
		update(next: (shown: boolean) => void) {
			onChange = next;
		},
		destroy() {
			observer.disconnect();
		},
	};
}
