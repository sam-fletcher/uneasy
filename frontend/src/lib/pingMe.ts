// pingMe.ts
// The "Ping me when it's my move ›" row above a watcher's copy (decisions: "Screen anatomy" >
// "Several players acting", the 2026-12-08 "Watching and handing off" block, `WH1-44`). Two facts
// decide it, and each is read in one place:
//
//   1. the viewer sees a copy right now  -> `copyPresence`, read off the fade's own switch
//   2. this device won't get a push      -> `pingRowVisible`, from lib/push.ts's state
//
// Nothing here fires the browser's permission prompt: the row only links to the Profile.

import type { PushState } from './push';

/** The one attribute that fades a copy (app.css, [data-watching]); `true` is a copy. */
const COPY = '[data-watching="true"]';

/** `on`: a copy is drawn. `held`: the last one left less than `COPY_HOLD_MS` ago. `off`: neither. */
export type CopyPresence = 'on' | 'held' | 'off';

/**
 * How long a copy that has left still counts.
 *
 * A step hands over in several messages: the first takes the old panel away (`scene.ended`,
 * `plan.resolved`) and `row_state.changed` brings the next, after the server's database work in
 * between. Painted apart, a frame had no copy at all, and the row blinked in it. The server now sends
 * them as one frame and the page applies it in one run (ADR-010, lib/handOff.ts), so this covers what is
 * left: a next step still loading, or a read that lands after its frame. It waits by the clock; nobody
 * sees a row leave 250ms late.
 */
export const COPY_HOLD_MS = 250;

/**
 * Shows the row for this viewer, on this device.
 *
 * A `held` copy counts only while the viewer is still a watcher: once the move is theirs
 * (`yourMove`, the heading's own "Your move"), what is on screen is their live screen, and the row
 * leaves in that same frame.
 *
 * Off and blocked are the two a player can fix from the Profile. `ios-needs-install` (iPhone
 * Safari, not yet on the Home Screen) shows it too: the decision's reason for hiding the row
 * "where the browser can't do push at all" is that the Profile has nothing to offer there, and
 * for this state the Profile does (the steps to install the app). Only `unsupported` is hidden,
 * with `on`. `null` is "not read yet": no row rather than a flash of one.
 */
export function pingRowVisible(input: { copy: CopyPresence; yourMove: boolean; pushState: PushState | null }): boolean {
	if (input.copy === 'off' || (input.copy === 'held' && input.yourMove)) return false;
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
 * A copy arriving is reported at once, so the row is in the copy's own frame; a copy leaving is
 * `held` first (`COPY_HOLD_MS`). It watches only the attribute and the tree's shape.
 */
export function copyPresence(node: HTMLElement, onChange: (copy: CopyPresence) => void) {
	let last: CopyPresence = 'off';
	let leaving: ReturnType<typeof setTimeout> | undefined;
	const report = (now: CopyPresence) => {
		if (now === last) return;
		last = now;
		onChange(now);
	};
	const read = () => {
		if (copyOnScreen(node)) {
			clearTimeout(leaving);
			report('on');
		} else if (last === 'on') {
			report('held');
			leaving = setTimeout(() => report('off'), COPY_HOLD_MS);
		}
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
		update(next: (copy: CopyPresence) => void) {
			onChange = next;
		},
		destroy() {
			clearTimeout(leaving);
			observer.disconnect();
		},
	};
}
