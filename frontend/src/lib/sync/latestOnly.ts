// Run a loader so that only the NEWEST call's answer is used.
//
// The Shake-Up screen reloads its snapshot after its own pick and again on every WebSocket event, so
// two GETs can be in flight together. If the older one answers last it would put the previous
// round's state back over the newer one. Each call is numbered; a call that is no longer the newest
// when its answer (or its failure) arrives is dropped, so it neither applies nor reports an error.

export function latestOnly<T>(
	load: () => Promise<T>,
	onResult: (value: T) => void,
	onError: (error: unknown) => void,
): () => Promise<void> {
	let seq = 0;
	return async () => {
		const mine = ++seq;
		try {
			const value = await load();
			if (mine !== seq) return;
			onResult(value);
		} catch (e) {
			if (mine !== seq) return;
			onError(e);
		}
	};
}
