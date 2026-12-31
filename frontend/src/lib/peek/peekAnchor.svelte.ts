// peekAnchor.svelte.ts — what a pressable thing that opens a peek does, for the three that are a whole
// element of their own: a track's heading on the Rankings sheet (TrackPeekLink), a plan's name
// in Help (PlanPeekLink) and the demand's red hand (DemandHandButton, a real button, which drops
// the role and tab stop). Call it from the component's script, since it reads the sheet's layer
// from context. The component keeps its element and its look:
//
//     <span bind:this={link.el} class={['x-link', { open: link.expanded }]} data-x-peek {...link.attrs}>
//
// The `data-…-peek` attribute is the component's, and PeekLayer's outside-press check lists it.

import {
	closePeek,
	nameClick,
	nameKeyDown,
	nameMouseDown,
	openedPeek,
	togglePeek,
	useAssetPeekLayer,
	type PeekSubject,
} from './assetPeek.svelte';

/** `peekID`: the card's element id, unique on the page (`$props.id()`). */
export function usePeekAnchor(subject: () => PeekSubject, peekID: string) {
	const layer = useAssetPeekLayer();
	let el = $state<HTMLElement>();
	const expanded = $derived(el != null && openedPeek()?.anchor === el);

	function press(keyboard: boolean) {
		if (!el || layer == null) return;
		togglePeek({ ...subject(), layer, anchor: el, id: peekID, keyboard });
	}

	// The word goes (its sheet closes, its tab changes) with its card open.
	$effect(() => {
		const node = el;
		if (!node) return;
		return () => {
			if (openedPeek()?.anchor === node) closePeek();
		};
	});

	return {
		/** False where nothing can draw a card (a component alone): show the plain words. */
		drawn: layer != null,
		get el() {
			return el;
		},
		set el(node: HTMLElement | undefined) {
			el = node;
		},
		get expanded() {
			return expanded;
		},
		get attrs() {
			return {
				role: 'button' as const,
				tabindex: 0,
				'aria-expanded': expanded,
				'aria-controls': expanded ? peekID : undefined,
				onclick: (e: MouseEvent) => nameClick(e, press),
				onkeydown: (e: KeyboardEvent) => nameKeyDown(e, press),
				onmousedown: nameMouseDown,
			};
		},
	};
}
