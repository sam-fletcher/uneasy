// assetPeek.ts — the two decisions an asset peek makes that need no browser: whether a name
// presses, and where its card goes (DECISIONS "Screen anatomy" > "Asset peeks", owner,
// 2026-12-11). Kept plain so both can be tested without a DOM; the state and the listeners are
// assetPeek.svelte.ts and components/peek.

import { COLUMN_MAX_PX, GUTTER_PX, TWO_COLUMN_PX } from './breakpoints';

/** The widest the card is drawn from two columns up. */
export const PEEK_MAX_WIDE_PX = 360;

/** From the name to the card's edge: the gap and the arrow that points back at the name. */
export const PEEK_OFFSET_PX = 10;

/** A card that fits neither side is never squeezed below this, however little room there is. */
export const PEEK_MIN_HEIGHT_PX = 96;

/** The arrow stays this far inside the card's corners. */
const ARROW_INSET_PX = 16;

/** Whether an asset's name in text can be pressed to read its card. The ruled cases
 *  ("Which names press") all reduce to these three: the client must know which asset it is, a
 *  name inside a control belongs to the control, and a set piece's peers are staged, not read. */
export function isPressableName(name: { found: boolean; inControl: boolean; setPiece: boolean }): boolean {
	return name.found && !name.inControl && !name.setPiece;
}

/** The card's width: a phone column less the gutters (a column is never wider than 440), and at
 *  most 360 from two columns up. `layoutWidth` is the viewport's width. */
export function peekWidth(layoutWidth: number): number {
	const max = layoutWidth < TWO_COLUMN_PX ? COLUMN_MAX_PX - 2 * GUTTER_PX : PEEK_MAX_WIDE_PX;
	return Math.min(max, layoutWidth - 2 * GUTTER_PX);
}

export interface Rect {
	left: number;
	right: number;
	top: number;
	bottom: number;
}

/** The part of the screen the player can see (`visualViewport`, which shrinks above the phone
 *  keyboard), in the same coordinates as `getBoundingClientRect`. */
export interface VisibleBox {
	left: number;
	top: number;
	width: number;
	height: number;
}

export interface PeekPlacement {
	left: number;
	top: number;
	width: number;
	side: 'below' | 'above';
	/** Set only when the card fits neither side: it is capped here and scrolls inside. */
	maxHeight: number | null;
	/** The arrow's centre, from the card's left edge. */
	arrowX: number;
}

/**
 * Where the card goes: below the name, above it when there is no room below, and on the side
 * with more room (capped, scrolling) when it fits neither. A card may prefer above instead, and
 * then goes below only when above has no room: a track's card on the Rankings sheet does, so the
 * board under its heading stays in view (owner, 2026-12-14).
 *
 * `rects` are the name's line boxes (`getClientRects()`): a name that wraps has two, and the
 * card points at the line nearest to it, the last one from below and the first from above.
 */
export function placePeek(input: {
	rects: Rect[];
	/** The card's height with nothing capping it. */
	height: number;
	view: VisibleBox;
	layoutWidth: number;
	/** The side tried first. Below unless the card says otherwise. */
	prefer?: 'below' | 'above';
	/** A card narrower than the usual width (`peekWidth`), drawn to its contents. */
	width?: number;
	/** Where the arrow points, when that is not the middle of the anchor: a glyph in a wider tap box. */
	aimX?: number;
}): PeekPlacement {
	const { rects, height, view, layoutWidth, prefer = 'below' } = input;
	const under = rects[rects.length - 1]!;
	const over = rects[0]!;

	const roomBelow = view.top + view.height - GUTTER_PX - (under.bottom + PEEK_OFFSET_PX);
	const roomAbove = over.top - PEEK_OFFSET_PX - (view.top + GUTTER_PX);

	let side: 'below' | 'above';
	let maxHeight: number | null = null;
	const [first, second] = prefer === 'below' ? (['below', 'above'] as const) : (['above', 'below'] as const);
	const room = { below: roomBelow, above: roomAbove };
	if (height <= room[first]) side = first;
	else if (height <= room[second]) side = second;
	else {
		side = roomBelow >= roomAbove ? 'below' : 'above';
		maxHeight = Math.max(PEEK_MIN_HEIGHT_PX, Math.floor(side === 'below' ? roomBelow : roomAbove));
	}

	const anchor = side === 'below' ? under : over;
	const top = side === 'below' ? anchor.bottom + PEEK_OFFSET_PX : anchor.top - PEEK_OFFSET_PX - (maxHeight ?? height);

	const width = Math.min(input.width ?? Infinity, peekWidth(layoutWidth));
	const centre = (anchor.left + anchor.right) / 2;
	const minLeft = view.left + GUTTER_PX;
	const maxLeft = Math.max(minLeft, view.left + view.width - GUTTER_PX - width);
	const left = clamp(centre - width / 2, minLeft, maxLeft);
	const arrowX = clamp((input.aimX ?? centre) - left, ARROW_INSET_PX, width - ARROW_INSET_PX);

	return { left, top, width, side, maxHeight, arrowX };
}

function clamp(value: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, value));
}
