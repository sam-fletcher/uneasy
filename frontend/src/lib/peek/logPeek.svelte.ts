// logPeek.svelte.ts — asset peeks for names inside HTML strings: the chat's log lines, drawn
// with {@html} by logMarkup.ts, where a name can't be an <AssetName>. One action on the feed
// does for every such name what that component does for its own: opens and moves the card,
// says it is open, and closes it if the name goes.

import { closePeek, nameClick, nameKeyDown, nameMouseDown, openedPeek, togglePeek } from './assetPeek.svelte';

let pressed = 0;

/** `{@attach fromAction(logPeek, () => layer)}`: `layer` is where the card is drawn (useAssetPeekLayer). */
export function logPeek(node: HTMLElement, layer: symbol | undefined) {
	const nameAt = (target: EventTarget | null) =>
		target instanceof Element ? target.closest<HTMLElement>('[data-asset-id]') : null;

	function press(el: HTMLElement, keyboard: boolean) {
		if (layer == null) return;
		// The same name again keeps its id, so togglePeek closes it.
		const id = el.getAttribute('aria-controls') ?? `log-asset-peek-${++pressed}`;
		togglePeek({ kind: 'asset', assetID: Number(el.dataset.assetId), layer, anchor: el, id, keyboard });
	}

	// Taken on the way down, so the line the name is in never sees the press.
	function onClick(e: MouseEvent) {
		const el = nameAt(e.target);
		if (el) nameClick(e, (keyboard) => press(el, keyboard));
	}
	function onKeyDown(e: KeyboardEvent) {
		const el = nameAt(e.target);
		if (el) nameKeyDown(e, (keyboard) => press(el, keyboard));
	}
	function onMouseDown(e: MouseEvent) {
		if (nameAt(e.target)) nameMouseDown(e);
	}

	const mine = () => {
		const open = openedPeek();
		return open && node.contains(open.anchor) ? open : null;
	};

	// The open name says so, as <AssetName> does.
	let marked: HTMLElement | null = null;
	$effect(() => {
		const el = mine()?.anchor;
		if (!el) return;
		const id = openedPeek()!.id;
		marked = el;
		el.classList.add('open');
		el.setAttribute('aria-expanded', 'true');
		el.setAttribute('aria-controls', id);
		return () => {
			marked = null;
			el.classList.remove('open');
			el.setAttribute('aria-expanded', 'false');
			el.removeAttribute('aria-controls');
		};
	});

	// A line redrawn or folded away takes its name with it.
	const gone = new MutationObserver(() => {
		if (marked && !marked.isConnected && openedPeek()?.anchor === marked) closePeek();
	});
	gone.observe(node, { childList: true, subtree: true });

	node.addEventListener('click', onClick, true);
	node.addEventListener('keydown', onKeyDown, true);
	node.addEventListener('mousedown', onMouseDown, true);

	return {
		destroy() {
			if (marked && openedPeek()?.anchor === marked) closePeek();
			gone.disconnect();
			node.removeEventListener('click', onClick, true);
			node.removeEventListener('keydown', onKeyDown, true);
			node.removeEventListener('mousedown', onMouseDown, true);
		},
	};
}
