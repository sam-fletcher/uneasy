// Syncing the viewer's declared ANY to the server, behind taps that apply locally first.
//
// The commit route is a full replace, so the desired state is always "whatever the screen holds
// right now": a tap while a POST is in flight only marks the track dirty, and the loop sends the
// newer state on its next pass (coalescing, not serialising).
//
// The server broadcasts `prologue.committed_hearts_changed` at commit, BEFORE it writes the HTTP
// response, so the viewer's own echo usually arrives while a later tap is still unsent. Applying it
// would reset the screen to the older set and the loop would then post that older set: two quick
// "+" taps would end as one. So while a sync is running the viewer's own echo is ignored (the
// screen already holds what they just did); everyone else's echo is applied as before.

import type { PrologueTrack } from '#lib/api/index.js';

export class CommitSync {
	#dirty: PrologueTrack | null = null;
	#flushing = false;

	/** Something of the viewer's is not yet on the server, or is on its way. */
	get busy(): boolean {
		return this.#flushing || this.#dirty != null;
	}

	markDirty(track: PrologueTrack): void {
		this.#dirty = track;
	}

	/** Whether a broadcast about `echoPlayerID` should be dropped: it is the viewer's own, and a
	 *  newer local state is still being sent. */
	ignoresEcho(viewerID: number | null, echoPlayerID: number): boolean {
		return viewerID != null && echoPlayerID === viewerID && this.busy;
	}

	/** Send every dirty track, reading the current state afresh each pass. A failure stops the
	 *  loop and clears the dirt (the caller reloads: the server is authoritative). */
	async flush(send: (track: PrologueTrack) => Promise<void>, onError: (e: unknown) => void): Promise<void> {
		if (this.#flushing) return;
		this.#flushing = true;
		try {
			while (this.#dirty != null) {
				const track = this.#dirty;
				this.#dirty = null;
				await send(track);
			}
		} catch (e) {
			this.#dirty = null;
			onError(e);
		} finally {
			this.#flushing = false;
		}
	}
}
