// assetPeek.svelte.ts — the one open asset peek, and what reaches the names that open it.
//
// An asset peek is a small read-only card anchored to a name in text (DECISIONS "Asset peeks").
// Three things travel by context:
//
//   the data      the table's assets, players and readable secrets. Where there is none (the
//                 landing page, a component test), no name presses.
//   the layer     where the card is drawn. A sheet over the table draws its own, so the card is
//                 inside the dialog's subtree (a screen reader treats anything outside an
//                 aria-modal dialog as not there) and above its scrim.
//   in a control  set by a control that wraps names (a chip, an option card, a row that opens),
//                 whose names stay plain: a press there is the control's. Told explicitly, not
//                 found with closest(): component tests run with no DOM.
//
// Only one peek is open in the whole app, so which one is module state, and EVERY way it closes
// goes through closePeek().

import { getContext, setContext, untrack } from 'svelte';
import type { Asset, Player, Secret } from './api';
import { isTextEntryTarget } from './sheetEscape';

export interface PeekData {
	assets: () => Asset[];
	players: () => Player[];
	/** The secrets this viewer can read (the server sends no others). */
	secrets: () => Secret[];
}

const DATA = Symbol('peekData');
const LAYER = Symbol('peekLayer');
const CONTROL = Symbol('nameInControl');
/** For a test that has to provide a table's data and a layer to a component it renders. */
export const PEEK_DATA_KEY = DATA;
export const PEEK_LAYER_KEY = LAYER;

export function provideAssetPeek(data: PeekData): void {
	setContext<PeekData>(DATA, data);
}

export function useAssetPeek(): PeekData | undefined {
	return getContext<PeekData | undefined>(DATA);
}

/** A surface that draws peeks for the names inside it says so once, then renders a
 *  `<PeekLayer>` with the returned layer. */
export function provideAssetPeekLayer(): symbol {
	const layer = Symbol('layer');
	setContext(LAYER, layer);
	return layer;
}

export function useAssetPeekLayer(): symbol | undefined {
	return getContext<symbol | undefined>(LAYER);
}

/** A control says whether names inside it belong to it. A getter: a finished-step line is only a
 *  button while it is cut. */
export function provideNameInControl(get: () => boolean): void {
	setContext(CONTROL, get);
}

export function useNameInControl(): (() => boolean) | undefined {
	return getContext<(() => boolean) | undefined>(CONTROL);
}

export interface OpenPeek {
	assetID: number;
	layer: symbol;
	/** The name that was pressed. */
	anchor: HTMLElement;
	/** The card's element id: the name's aria-controls, and how closing finds it. */
	id: string;
	/** Opened from the keyboard, so focus moves into the card (to read and scroll it). */
	keyboard: boolean;
}

let current = $state.raw<OpenPeek | null>(null);

export function openedPeek(): OpenPeek | null {
	return current;
}

/** A press on a name: the same name again closes; another name moves the card to it. */
export function togglePeek(next: OpenPeek): void {
	if (untrack(() => current)?.anchor === next.anchor) closePeek();
	else current = next;
}

/** The one way a peek closes. A focus that was in the card goes back to its name; a focus
 *  elsewhere (the field the player tapped) is left alone. */
export function closePeek(): void {
	const was = untrack(() => current);
	if (!was) return;
	if (typeof document !== 'undefined') {
		const card = document.getElementById(was.id);
		if (card?.contains(document.activeElement) && was.anchor.isConnected) {
			was.anchor.focus({ preventScroll: true });
		}
	}
	current = null;
}

// What a pressable name does with its events. <AssetName> puts these on its span; the chat
// feed, whose log lines are HTML strings, delegates to them (logPeek.svelte.ts).

/** `press` is told whether it came from the keyboard. */
export function nameClick(e: MouseEvent, press: (keyboard: boolean) => void): void {
	// The press is the name's: a chat message or log line must not show its time under it.
	e.preventDefault();
	e.stopPropagation();
	press(e.detail === 0);
}

export function nameKeyDown(e: KeyboardEvent, press: (keyboard: boolean) => void): void {
	if (e.key !== 'Enter' && e.key !== ' ') return;
	e.preventDefault();
	e.stopPropagation();
	press(true);
}

/** A tap while typing keeps the field's keyboard up. */
export function nameMouseDown(e: MouseEvent): void {
	if (isTextEntryTarget(document.activeElement)) e.preventDefault();
}
