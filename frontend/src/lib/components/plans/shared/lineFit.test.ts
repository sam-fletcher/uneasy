import { describe, expect, it } from 'vitest';
import { isCut, type Measurable } from './lineFit';

// A line with no layout engine to ask: a fake element whose scrollWidth behaves
// the way a browser's does. A shut line is one line, so its scrollWidth is the
// width of its words. An open line wraps (`white-space: normal`), so its
// scrollWidth is only ever as wide as its box. isCut has to answer "would it
// fit on ONE line?" for both, by asking as if it were nowrap.
function fakeLine(words: number, room: number, startWhiteSpace = ''): Measurable & { styleLog: string[] } {
	const styleLog: string[] = [];
	let whiteSpace = startWhiteSpace;
	const el = {
		clientWidth: room,
		get scrollWidth() {
			return whiteSpace === 'normal' ? Math.min(words, room) : words;
		},
		style: {
			get whiteSpace() {
				return whiteSpace;
			},
			set whiteSpace(v: string) {
				styleLog.push(v);
				whiteSpace = v;
			},
		},
		styleLog,
	};
	return el;
}

describe('isCut', () => {
	it('is false when the words fit and true when they run past the room', () => {
		expect(isCut(fakeLine(200, 300))).toBe(false);
		expect(isCut(fakeLine(300, 300))).toBe(false);
		expect(isCut(fakeLine(301, 300))).toBe(true);
	});

	it('still says cut for an open, wrapped line, and says fits once the room has grown', () => {
		// Open and wrapped, a naive scrollWidth reads as "fits": 300 of 300.
		expect(isCut(fakeLine(400, 300, 'normal'))).toBe(true);
		expect(isCut(fakeLine(400, 500, 'normal'))).toBe(false);
	});

	it("counts room the line's own chevron is taking, so the answer does not depend on how it got here", () => {
		// 374px of words; a 400px row with a 28px chevron leaves the text 372. Shut and
		// showing the chevron, the line must not be called cut when, plain, it would fit.
		expect(isCut(fakeLine(374, 372))).toBe(true);
		expect(isCut(fakeLine(374, 372), 28)).toBe(false);
		// Past the room it would have without the chevron, it is cut either way.
		expect(isCut(fakeLine(401, 372), 28)).toBe(true);
		expect(isCut(fakeLine(401, 400))).toBe(true);
	});

	it("puts the line's own white-space back, so nothing is drawn differently", () => {
		const open = fakeLine(400, 300, 'normal');
		isCut(open);
		expect(open.style.whiteSpace).toBe('normal');
		const shut = fakeLine(400, 300, '');
		isCut(shut);
		expect(shut.style.whiteSpace).toBe('');
	});
});
