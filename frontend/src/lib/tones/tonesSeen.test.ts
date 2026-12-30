import { describe, it, expect } from 'vitest';
import {
	topToneRev,
	tonesDot,
	tonesSeenThrough,
	ownWriteMovesMarker,
	withToneRev,
	dotBeforeOwnWrite,
} from './tonesSeen';

// The Tones row's blue dot: a tone changed since the player last had the sheet
// open. Same shape as the Laws/Rumors dot, with one catch the tests pin below:
// the player's own write must not light their dot, and must not swallow other
// players' earlier unseen changes either.

const t = (id: number, rev?: number) => ({ id, rev });

describe('topToneRev', () => {
	it('is 0 when nothing has changed (seeded topics sit at rev 0) or the server sends no rev', () => {
		expect(topToneRev([])).toBe(0);
		expect(topToneRev([t(1, 0), t(2, 0)])).toBe(0);
		expect(topToneRev([t(1), t(2)])).toBe(0);
	});

	it('is the highest rev on any topic', () => {
		expect(topToneRev([t(1, 4), t(2, 9), t(3, 0)])).toBe(9);
	});
});

describe('tonesDot', () => {
	it('lights when a topic changed after the marker', () => {
		expect(tonesDot([t(1, 5)], 4)).toBe(true);
	});

	it('is dark at the marker and below it', () => {
		expect(tonesDot([t(1, 5)], 5)).toBe(false);
		expect(tonesDot([t(1, 5)], 8)).toBe(false);
	});

	it('is dark for a fresh game: nothing has changed, so nothing is new', () => {
		expect(tonesDot([t(1, 0), t(2, 0)], 0)).toBe(false);
	});

	it('is dark while the marker is unknown: null (not loaded) and undefined (older server) show nothing', () => {
		expect(tonesDot([t(1, 5)], null)).toBe(false);
		expect(tonesDot([t(1, 5)], undefined)).toBe(false);
	});
});

describe('tonesSeenThrough', () => {
	it('reports the newest rev on screen when it is above the marker', () => {
		expect(tonesSeenThrough([t(1, 5), t(2, 9)], 4)).toBe(9);
	});

	it('reports nothing when nothing is above the marker, or the marker is unknown', () => {
		expect(tonesSeenThrough([t(1, 5)], 5)).toBeNull();
		expect(tonesSeenThrough([t(1, 5)], null)).toBeNull();
		expect(tonesSeenThrough([t(1, 5)], undefined)).toBeNull();
	});
});

describe('ownWriteMovesMarker', () => {
	it('moves it while the sheet is open: everything up to now is on screen', () => {
		expect(ownWriteMovesMarker(true, true)).toBe(true);
		expect(ownWriteMovesMarker(true, false)).toBe(true);
	});

	it('moves it for a write that outlives the sheet when nothing was unseen before it', () => {
		expect(ownWriteMovesMarker(false, false)).toBe(true);
	});

	it('leaves it alone when a dot was lit and the sheet is shut: the write must not swallow what is unseen', () => {
		expect(ownWriteMovesMarker(false, true)).toBe(false);
	});
});

describe('withToneRev', () => {
	it("raises one topic's rev", () => {
		expect(withToneRev([t(1, 2), t(2, 3)], 2, 9)).toEqual([t(1, 2), t(2, 9)]);
	});

	it('never lowers a rev, so a slow echo of an older write cannot relight a cleared dot', () => {
		const topics = [t(1, 9)];
		expect(withToneRev(topics, 1, 4)).toBe(topics);
	});

	it('changes nothing for an unknown topic or an unknown rev', () => {
		const topics = [t(1, 2)];
		expect(withToneRev(topics, 7, 9)).toBe(topics);
		expect(withToneRev(topics, 1, undefined)).toBe(topics);
	});
});

describe('dotBeforeOwnWrite', () => {
	it('ignores the topic being written: its own broadcast may land before the PUT answers', () => {
		// The player's add drew rev 9; its echo is already in the list, above the marker 4.
		expect(dotBeforeOwnWrite([t(1, 0), t(2, 9)], 2, 4)).toBe(false);
	});

	it("still counts other topics: those are other players' unseen changes", () => {
		expect(dotBeforeOwnWrite([t(1, 7), t(2, 9)], 2, 4)).toBe(true);
	});

	it('is dark while the marker is unknown', () => {
		expect(dotBeforeOwnWrite([t(1, 7)], 2, null)).toBe(false);
	});
});
