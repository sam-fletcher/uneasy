// copyDim.ts — a live step dimming into a watcher's copy right after your own move (owner,
// 2026-12-27, DECISIONS "Motion", "Right after your own move"): it dims where it is, 300ms.
//
// One place for every switch in every phase: a `data-watching` that goes false → true under the
// play column, on this tab's own move, carries `data-dimming` while app.css animates the boxes it
// fades. Nothing was faded before that flip, so nothing can flash. A part of the viewer's own that
// moves within a copy stays instant, and a copy that is newly drawn arrives still.

export function copyDim(column: HTMLElement, mine: () => boolean) {
	const latest = new WeakMap<HTMLElement, number>();
	const observer = new MutationObserver((records) => {
		for (const record of records) {
			const box = record.target as HTMLElement;
			if (box.dataset.watching !== 'true') {
				delete box.dataset.dimming;
				continue;
			}
			// A body that is settling in arrives faded as it rises (shared/StepCell.svelte).
			if (record.oldValue !== 'false' || !mine() || box.querySelector('.step-rising')) continue;
			box.dataset.dimming = '';
			const mark = (latest.get(box) ?? 0) + 1;
			latest.set(box, mark);
			const dims = box.getAnimations({ subtree: true }).filter((a) => (a as CSSAnimation).animationName === 'copy-dim');
			// Taken off when it ends, or a part that moves later would dim from live again.
			void Promise.allSettled(dims.map((a) => a.finished)).then(() => {
				if (latest.get(box) === mark) delete box.dataset.dimming;
			});
		}
	});
	observer.observe(column, {
		subtree: true,
		attributes: true,
		attributeFilter: ['data-watching'],
		attributeOldValue: true,
	});
	return { destroy: () => observer.disconnect() };
}
