// typingInPlay.svelte.ts — whether someone is typing on Play. The roll's sheet then waits and Play is
// left as it is: losing their words or their keyboard is worse than losing the suspense (DECISIONS
// "The roll's sheet").
//
// `focusout` alone isn't enough to know they have stopped: a field taken off the page fires no blur
// in Safari, iOS can keep a field focused after a button is tapped, and a tap on Submit must land
// before a sheet rises under the finger. So the answer is read off `document.activeElement`, again
// whenever the page changes under someone typing, and a field left while a finger is down still
// counts until it lifts.
//
// The page changing, not the message that changed it: a frame is applied before it is drawn, and a
// read it asks for lands later still.

import { isTextEntryTarget } from '#lib/sheets/sheetEscape.js';

export function createTypingInPlay(play: () => HTMLElement | null) {
	let typing = $state(false);
	let pointerDown = false;
	let later: ReturnType<typeof setTimeout> | undefined;

	/** A field in Play that is on the page, enabled and focused. */
	function inField(): boolean {
		const el = document.activeElement;
		return (
			el != null &&
			el.isConnected &&
			!(el as HTMLInputElement).disabled &&
			isTextEntryTarget(el) &&
			(play()?.contains(el) ?? false)
		);
	}

	function check() {
		if (inField()) typing = true;
		else if (!pointerDown) typing = false;
	}

	// After the event has been delivered: a focus moving between fields, and the click that follows a
	// finger lifting.
	function soon() {
		clearTimeout(later);
		later = setTimeout(check, 0);
	}

	return {
		/** Reactive. */
		get typing() {
			return typing;
		},
		/** The same, read now. */
		now: () => inField() || (typing && pointerDown),
		/** Listens to the document; the returned function stops. */
		listen(): () => void {
			const down = () => {
				pointerDown = true;
			};
			const up = () => {
				pointerDown = false;
				soon();
			};
			const on: [string, () => void][] = [
				['focusin', soon],
				['focusout', soon],
				['pointerdown', down],
				['pointerup', up],
				// A scroll that begins under a finger ends here, not in pointerup.
				['pointercancel', up],
			];
			for (const [type, fn] of on) document.addEventListener(type, fn, true);
			// After the change is drawn: a field taken away or locked is seen as it is now.
			const drawn = new MutationObserver(() => {
				if (typing) check();
			});
			drawn.observe(document.body, {
				subtree: true,
				childList: true,
				attributeFilter: ['disabled'],
			});
			return () => {
				drawn.disconnect();
				clearTimeout(later);
				for (const [type, fn] of on) document.removeEventListener(type, fn, true);
			};
		},
	};
}
