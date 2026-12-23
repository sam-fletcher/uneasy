// sceneAnswer.ts — the presses of "Nothing to add" and "Sit this one out". The button's state is the
// server's (the row state), which can arrive before or after the request's own reply, so a press says
// on or off from what is drawn, never "toggle", and nothing else is sent until the reply is in.

import type { SceneAnswer } from '#lib/api/scenes.js';

export function createScenePresser(
	send: (answer: SceneAnswer, on: boolean) => Promise<unknown>,
	onBusy: (busy: boolean) => void = () => {},
) {
	let busy = false;
	/** `pressed` is the button as drawn now. Resolves false when a press was already in flight. */
	return async (answer: SceneAnswer, pressed: boolean): Promise<boolean> => {
		if (busy) return false;
		busy = true;
		onBusy(true);
		try {
			await send(answer, !pressed);
			return true;
		} finally {
			busy = false;
			onBusy(false);
		}
	};
}
