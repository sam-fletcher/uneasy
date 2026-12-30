// assetPeek.svelte.ts — the one open peek, and what reaches the names and links that open it.
//
// A peek is a small read-only card anchored to words in text: an asset's name (DECISIONS "Asset
// peeks"), the "Laws, rumors and tones" link under a writing field (DECISIONS "Laws, rumors
// and tones while writing", owner, 2026-12-12), a track's heading on the Rankings sheet, which
// lists that track's plans (owner, 2026-12-14), a plan's name in Help's Plans tab, which gives
// that plan's summary (DECISIONS "Plan summaries", 2026-12-15), or dice that share one place on the
// roll's sheet, which names each (DECISIONS "The roll's sheet"). Three things travel by context:
//
//   the data      the table's assets, players, readable secrets, laws, treaties, rumors,
//                 truths and tones. Where there is none (the landing page, a component test), no name
//                 presses and no link is drawn.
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
import type {
	Asset,
	Law,
	Plan,
	Player,
	PlanType,
	RankingCategory,
	Rumor,
	Secret,
	ToneTopic,
	Treaty,
	Truth,
} from '#lib/api/index.js';
import { isTextEntryTarget } from '#lib/sheets/sheetEscape.js';

export interface PeekData {
	assets: () => Asset[];
	players: () => Player[];
	/** Every plan, for the demand card, which reads the demand live. */
	plans: () => Plan[];
	/** The secrets this viewer can read (the server sends no others). */
	secrets: () => Secret[];
	laws: () => Law[];
	treaties: () => Treaty[];
	rumors: () => Rumor[];
	truths: () => Truth[];
	toneTopics: () => ToneTopic[];
	/** True once the Main Event has begun. */
	tonesLocked: () => boolean;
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

/** What the card shows: one asset, the table's laws, rumors and tones, one track's plans, or one
 *  plan's summary, or the Make Demands winner's demand on a plan (the four draws and who holds each). */
export type PeekSubject =
	| { kind: 'asset'; assetID: number }
	| { kind: 'record' }
	| { kind: 'track'; track: RankingCategory }
	| { kind: 'plan'; planType: PlanType }
	/** `handPlanID`: the plan the pressed hand is on, where it can differ from the demanded one; null
	 *  when it is on a step of no plan (a delayed newcomer's arrival). */
	| { kind: 'demand'; planID: number; handPlanID?: number | null }
	/** `dice`: every die in the place, in the order to list them. */
	| { kind: 'dice'; title: string; dice: { id: number; face: number; playerID: number; assetID: number | null }[] };

export type OpenPeek = PeekSubject & {
	layer: symbol;
	/** The name or link that was pressed. */
	anchor: HTMLElement;
	/** The card's element id: the anchor's aria-controls, and how closing finds it. */
	id: string;
	/** Opened from the keyboard, so focus moves into the card (to read and scroll it). */
	keyboard: boolean;
};

let current = $state.raw<OpenPeek | null>(null);

export function openedPeek(): OpenPeek | null {
	return current;
}

/** A press on a name or link: the same one again closes; another moves the card to it. */
export function togglePeek(next: OpenPeek): void {
	if (untrack(() => current)?.anchor === next.anchor) closePeek();
	else current = next;
}

/** The one way a peek closes. A focus that was in the card goes back to its anchor; a focus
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
