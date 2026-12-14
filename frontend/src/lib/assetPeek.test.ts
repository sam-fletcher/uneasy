import { describe, expect, it } from 'vitest';
import { isPressableName, PEEK_OFFSET_PX, peekWidth, placePeek, type Rect } from './assetPeek';

/*
 * The two decisions a peek makes that need no browser (DECISIONS "Asset peeks"): which names
 * press, and where the card goes.
 */

describe('isPressableName', () => {
	const name = { found: true, inControl: false, setPiece: false };
	it('presses a name the client can place', () => {
		expect(isPressableName(name)).toBe(true);
	});
	it('does not press a name with no asset, one inside a control, or a set piece', () => {
		expect(isPressableName({ ...name, found: false })).toBe(false);
		expect(isPressableName({ ...name, inControl: true })).toBe(false);
		expect(isPressableName({ ...name, setPiece: true })).toBe(false);
	});
});

describe('peekWidth', () => {
	it('is the column less its 8px gutters on a phone', () => {
		expect(peekWidth(375)).toBe(359);
		expect(peekWidth(360)).toBe(344);
	});
	it('stops at a column’s widest on a wide phone, and at 360 from two columns up', () => {
		expect(peekWidth(600)).toBe(424);
		expect(peekWidth(744)).toBe(360);
		expect(peekWidth(1280)).toBe(360);
	});
});

describe('placePeek', () => {
	const PHONE = { left: 0, top: 0, width: 375, height: 667 };
	const word = (top: number, left = 100, width = 80): Rect => ({ left, right: left + width, top, bottom: top + 20 });
	const place = (rects: Rect[], height: number, view = PHONE, layoutWidth = 375) =>
		placePeek({ rects, height, view, layoutWidth });

	it('opens below the name when there is room, with no cap', () => {
		const p = place([word(100)], 200);
		expect(p.side).toBe('below');
		expect(p.top).toBe(120 + PEEK_OFFSET_PX);
		expect(p.maxHeight).toBeNull();
	});

	it('flips above when there is no room below', () => {
		const p = place([word(500)], 200);
		expect(p.side).toBe('above');
		expect(p.top + 200).toBe(500 - PEEK_OFFSET_PX);
		expect(p.maxHeight).toBeNull();
	});

	it('caps and scrolls on the side with more room when it fits neither', () => {
		// A 375×667 phone with the keyboard up: 367 visible, the name near the middle.
		const view = { left: 0, top: 0, width: 375, height: 367 };
		const low = place([word(220)], 500, view);
		expect(low.side).toBe('above');
		expect(low.maxHeight).toBe(220 - PEEK_OFFSET_PX - 8);
		// Above the name, the capped card ends at the margin below the top of the screen.
		expect(low.top).toBe(8);

		const high = place([word(60)], 500, view);
		expect(high.side).toBe('below');
		expect(high.maxHeight).toBe(367 - 8 - (80 + PEEK_OFFSET_PX));
		expect(high.top + high.maxHeight!).toBe(367 - 8);
	});

	it('keeps to the part of the screen above the keyboard, scrolled or not', () => {
		const view = { left: 0, top: 100, width: 375, height: 367 };
		const p = place([word(420)], 150, view);
		expect(p.side).toBe('above');
		expect(p.top + 150).toBe(420 - PEEK_OFFSET_PX);
	});

	it('opens above when the card prefers it, and below only when above has no room', () => {
		const p = placePeek({ rects: [word(500)], height: 150, view: PHONE, layoutWidth: 375, prefer: 'above' });
		expect(p.side).toBe('above');
		expect(p.top + 150).toBe(500 - PEEK_OFFSET_PX);
		// Room below and above alike: a card that prefers above still goes above.
		expect(placePeek({ rects: [word(300)], height: 150, view: PHONE, layoutWidth: 375, prefer: 'above' }).side).toBe(
			'above',
		);
		const high = placePeek({ rects: [word(60)], height: 150, view: PHONE, layoutWidth: 375, prefer: 'above' });
		expect(high.side).toBe('below');
		expect(high.maxHeight).toBeNull();
	});

	it("draws a narrow card at its own width, centred on the name, never wider than the column's", () => {
		const p = placePeek({ rects: [word(500, 140, 90)], height: 150, view: PHONE, layoutWidth: 375, width: 180 });
		expect(p.width).toBe(180);
		expect(p.left).toBe(185 - 90);
		expect(p.arrowX).toBe(90);
		expect(placePeek({ rects: [word(500)], height: 150, view: PHONE, layoutWidth: 375, width: 900 }).width).toBe(359);
	});

	it('spans the phone with 8px gutters, the arrow at the name', () => {
		const p = place([word(100, 300, 60)], 100);
		expect(p.left).toBe(8);
		expect(p.width).toBe(359);
		expect(p.arrowX).toBe(330 - 8);
	});

	it('sits under the word on a wide screen, held inside the gutters', () => {
		const wide = { left: 0, top: 0, width: 1280, height: 800 };
		const mid = place([word(100, 600, 80)], 100, wide, 1280);
		expect(mid.width).toBe(360);
		expect(mid.left).toBe(640 - 180);
		const edge = place([word(100, 1250, 30)], 100, wide, 1280);
		expect(edge.left).toBe(1280 - 8 - 360);
		// The arrow stays inside the corner even when the name is past it.
		expect(edge.arrowX).toBe(360 - 16);
	});

	it('points at the last line of a wrapped name from below, the first from above', () => {
		const wrapped = [word(100, 250, 100), word(124, 20, 40)];
		const below = place(wrapped, 100);
		expect(below.top).toBe(144 + PEEK_OFFSET_PX);
		expect(below.arrowX).toBe(40 - 8);
		const above = place([word(500, 250, 100), word(524, 20, 40)], 200);
		expect(above.side).toBe('above');
		expect(above.top + 200).toBe(500 - PEEK_OFFSET_PX);
		expect(above.arrowX).toBe(300 - 8);
	});
});
